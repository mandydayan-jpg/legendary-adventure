import type { Gaze } from './aim.ts';
import { BARREL_M, between, gaze, gazeOf, lay, muzzle, TUBE_M } from './aim.ts';
import type { Kit, RoleId, Side, WeaponId } from './arsenal.ts';
import { CHARGE, FRAGMENTS, G, GRENADES, kitOf, redKit, SHELL_V0, SHELLS, WEAPONS, ZERO_M } from './arsenal.ts';
import type { Solid } from './collision.ts';
import { CollisionWorld } from './collision.ts';
import type { Core, Input, Mods } from './core.ts';
import { BTN, CMD, DT, eyeHeight, eyeOf, idleInput, makeCore, OUT, RADIUS, spreadOf, statureOf, stepCore, supplies } from './core.ts';
import type { Door } from './doors.ts';
import { DOOR_REACH } from './doors.ts';
import type { Drive, EngineState, Pedals } from './drive.ts';
import { NO_PEDALS, speedOf, start, stop, yawOf } from './drive.ts';
import { into, place } from './fleet.ts';
import { angDiff, clamp, lerp, Rng } from './math.ts';
import type { Ride, RideCue } from './ride.ts';
import { BACK_RATE, canReach, cues, ENTER_SEC, EXIT_SEC, EXIT_YAW, seatAt } from './ride.ts';
import type { Weather } from './sky.ts';
import { roadDistance } from './terrain.ts';
import type { VehicleState } from './vehicles.ts';
import { BESIDE_DOOR, ENGINE_HITS_TO_BURN, ENGINE_POWER, makeVehicle, STAGE, stepVehicle } from './vehicles.ts';
import type { Breach, Village } from './village.ts';
import { MAT } from './village.ts';

export interface Fighter {
  id: number;
  side: Side;
  name: string;
  role: RoleId | null;
  kit: Kit;
  core: Core;
  hp: number;
  /** 0-100, pressure from near misses and blasts. */
  supp: number;
  /** Seconds of stun left, and how strong it was. */
  stun: number;
  stunMax: number;
  /** Seconds left after fragments: a wound that does not heal by itself yet, shock with shaking hands (and how strong it was), slower steps. */
  wound: number;
  shock: number;
  shockMax: number;
  slow: number;
  /** Direction of the weapon including recoil. */
  yaw: number;
  pitch: number;
  alive: boolean;
  /** Seconds since the last change of alive. */
  since: number;
  hurtAt: number;
  shotAt: number;
  /** Direction the last hit came from, for the fall. */
  hitYaw: number;
  /** Which way a downed body falls and other choices of the picture. */
  seed: number;
  /** Lets the opponents pause without being removed. */
  brainless: boolean;
  /** At a steering wheel, or on the way there or back. */
  ride: Ride | null;
}

export interface Bullet {
  id: number;
  by: number;
  side: Side;
  weapon: WeaponId;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  flown: number;
  tracer: boolean;
  whiz: number;
}
export type FlyKind = 'FRAG' | 'SMOKE' | 'STUN' | 'HE' | 'SHELL_SMOKE' | 'ILLUM' | 'ROCKET';
/** Everything that is thrown or launched. */
export interface Flyer {
  id: number;
  kind: FlyKind;
  by: number;
  side: Side;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Seconds to go, or flight time for rounds that burst on impact. */
  t: number;
  rest: boolean;
}
/** A place on a surface that something flew against, the direction the surface faces, and which solid it was (-1 = ground). */
export interface Contact {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  box: number;
}
/** Where a grenade in the hand or the round in the launcher would go right now. Calculated with the steps of the flight itself. */
export interface Flight {
  kind: FlyKind;
  /** Place after each step, three numbers each, and how many places there are. */
  path: Float64Array;
  n: number;
  /** First surface on the way, seconds until it gets there, and the number of places before it. Null when it goes off in the air. */
  hit: (Contact & { t: number; n: number }) | null;
  /** Where it will go off and after how many seconds. */
  end: { x: number; y: number; z: number; t: number };
  /** What the blast there would do to the thrower who stays where they are: 0 = nothing, 1 = wound, 2 = kill. */
  danger: 0 | 1 | 2;
}
export const makeFlight = (): Flight => ({ kind: 'FRAG', path: new Float64Array(3 * 330), n: 0, hit: null, end: { x: 0, y: 0, z: 0, t: 0 }, danger: 0 });
export interface Cloud {
  id: number;
  x: number;
  y: number;
  z: number;
  r: number;
  t: number;
  life: number;
}
export interface Flare {
  id: number;
  x: number;
  y: number;
  z: number;
  t: number;
  life: number;
}
export interface Placed {
  id: number;
  breach: number;
  by: number;
  trigger: 0 | 1;
  /** Seconds to the blast, negative while it waits for the remote. */
  t: number;
  x: number;
  y: number;
  z: number;
}
export interface TargetState {
  x: number;
  y: number;
  z: number;
  range: number;
  hits: number;
  /** 0 = standing, 1 = lying. */
  down: number;
  back: number;
}

export type GameEvent =
  | { t: 'shot'; id: number; weapon: WeaponId; x: number; y: number; z: number; dx: number; dy: number; dz: number; tracer: boolean }
  | { t: 'impact'; x: number; y: number; z: number; nx: number; ny: number; nz: number; mat: number; weapon: WeaponId }
  | { t: 'blood'; id: number; by: number; x: number; y: number; z: number; dx: number; dy: number; dz: number; part: 'HEAD' | 'CHEST' | 'LEGS'; dmg: number }
  | { t: 'down'; id: number; by: number; weapon: Cause; head: boolean }
  | { t: 'whiz'; id: number; x: number; y: number; z: number }
  | { t: 'boom'; kind: FlyKind | 'CHARGE'; x: number; y: number; z: number; r: number }
  | { t: 'smoke'; id: number; x: number; y: number; z: number; r: number; life: number }
  | { t: 'flare'; id: number; x: number; y: number; z: number; life: number }
  | { t: 'bounce'; kind: FlyKind; x: number; y: number; z: number; v: number }
  | { t: 'launch'; id: number; kind: FlyKind; x: number; y: number; z: number }
  | { t: 'pin'; id: number }
  | { t: 'throw'; id: number; kind: FlyKind }
  | { t: 'breach'; id: number; kind: 'DOOR' | 'WALL' }
  /** A door starts to swing or falls into its lock. quiet: opened with care by someone who crouches. */
  | { t: 'door'; id: number; by: number; act: 'OPEN' | 'CLOSE' | 'SHUT'; quiet: boolean; x: number; y: number; z: number }
  | { t: 'placed'; charge: number; breach: number; trigger: 0 | 1; x: number; y: number; z: number }
  | { t: 'beep'; charge: number; x: number; y: number; z: number; last: boolean }
  | { t: 'glass'; id: number; x: number; y: number; z: number }
  | { t: 'vehicle'; id: number; stage: number; hits: number }
  | { t: 'engine'; id: number; hits: number }
  /** Somebody gets into a vehicle or out of it: what is heard of it, and when they sit, stand outside again, or cannot get out here. */
  | { t: 'ride'; id: number; vehicle: number; act: RideCue | 'BEGIN' | 'SEATED' | 'OUT' | 'STUCK' | 'ESCAPE'; x: number; y: number; z: number }
  | { t: 'ignition'; vehicle: number; state: EngineState; x: number; y: number; z: number }
  /** Speed lost against something solid. */
  | { t: 'crash'; vehicle: number; v: number; x: number; y: number; z: number }
  | { t: 'target'; i: number; range: number; x: number; y: number; z: number; dx: number; dy: number }
  | { t: 'reload'; id: number; done: boolean }
  | { t: 'step'; id: number; x: number; y: number; z: number; sprint: boolean; crouch: boolean }
  | { t: 'land'; id: number; hard: boolean; quiet: boolean; x: number; y: number; z: number }
  /** Somebody grips the edge of a wall to get over it. high: pulls up with both arms. */
  | { t: 'climb'; id: number; high: boolean; quiet: boolean; x: number; y: number; z: number }
  | { t: 'empty'; id: number }
  | { t: 'stunned'; id: number; k: number }
  /** Fragments: how far away, whether deadly, and how strong the shock is (0-1). */
  | { t: 'fragments'; id: number; by: number; kind: 'FRAG' | 'HE'; d: number; dmg: number; k: number }
  | { t: 'spawn'; id: number };

/** What a player could do right now with the use key. */
export interface UseHint {
  breach: Breach;
  can: boolean;
  /** Why not: no charge left, charge already there, wrong role. */
  why: '' | 'ROLE' | 'EMPTY' | 'ARMED';
}
/** Door in reach and what the use key would do with it. */
export interface DoorHint {
  door: Door;
  open: boolean;
}

/** Vehicle whose driver's door is in reach, and why nobody gets in. */
export interface RideHint {
  vehicle: number;
  why: '' | 'ROOM' | 'FIRE' | 'TAKEN';
}
/** What put somebody out of action. */
export type Cause = WeaponId | FlyKind | 'CHARGE' | 'FIRE' | 'VEHICLE';

export type GroundKind = 'ASPHALT' | 'DIRT' | 'SAND' | 'CONCRETE' | 'TILE' | 'GRAVEL';

const HIT = { HEAD: 4.2, CHEST: 1, LEGS: 0.62 } as const;
/** Rockets and breaching charges: damage at the middle, radius, and the share that gets through cover. */
const BLAST = { ROCKET: { r: 6.5, max: 190, behind: 0.3 }, CHARGE: { r: CHARGE.radiusM, max: 130, behind: 0.1 } } as const;
/** How far a blast reaches: people, plates of the range, window panes, vehicles that catch fire. Metres. */
const REACH = {
  FRAG: { people: GRENADES[0]!.radiusM, plates: FRAGMENTS.lethalM, glass: 10.5, vehicle: 1.4 }, HE: { people: SHELLS[0]!.radiusM!, plates: FRAGMENTS.lethalM, glass: 9, vehicle: 2.2 },
  ROCKET: { people: BLAST.ROCKET.r, plates: BLAST.ROCKET.r * 0.7, glass: BLAST.ROCKET.r * 1.5, vehicle: 2.2 }, CHARGE: { people: BLAST.CHARGE.r, plates: BLAST.CHARGE.r * 0.7, glass: BLAST.CHARGE.r * 1.5, vehicle: 2.2 },
} as const;
/** Heights of a body, as shares of it, and steps to the sides in metres, that a blast is checked against. One free line is enough to be hit. */
const BODY_AT = [0.08, 0.2, 0.32, 0.44, 0.56, 0.68, 0.8, 0.9, 0.98] as const;
const BODY_SIDE = [0, 0.2, -0.2] as const;
/** Farthest point that a sight can be set to. */
const FAR_M = 1200;
/** Throw of a hand grenade: its own speed, how much of it a crouching thrower has left, and how far above the line of sight it goes off. */
const THROW = { speed: 15.5, crouched: 0.86, lift: 0.2 } as const;
/** Where the open right hand lets go of a grenade, metres from the eye to the right, up and forward, how far it stays away from walls, and the distance at which the throw crosses the line of sight. */
const HAND = { right: 0.24, up: 0.06, forward: 0.4, free: 0.07, crossM: 16 } as const;
/** What a hand grenade keeps of its speed away from a surface that it hits, and what it loses along it. */
const BOUNCE = { back: 0.36, slide: 0.3 } as const;
/** Distance between the middle of a grenade and a surface that it touches. */
const THICK = 0.04;
const RESPAWN_SEC = 4;
/** Feet of somebody at the wheel, in the axes of the vehicle, and the height of the eyes above them. */
const SEAT = { x: -0.37, y: 0.38, z: -0.05, eye: 1.21 } as const;
/** Where somebody stands who gets out, and where they go when the driver's door is blocked and it burns. */
const NEXT_TO = [[BESIDE_DOOR.x, BESIDE_DOOR.z], [BESIDE_DOOR.x, 0], [-1.4, 0.7], [-1.4, 1.2]] as const;
const AWAY = [[1.5, 0], [1.5, 1.4], [1.5, -1.4], [-1.5, 2], [-1.5, -2], [0, 3.5], [0, -3.1], [2.4, 0], [-2.4, 0]] as const;
/** Collisions: loss of speed in m/s from which a driver is hurt, and speed from which people outside are. */
const CRASH = { driver: 9, people: 2.5 } as const;

/** The rules of the prototype. Knows nothing about pictures and sound, so the same code can run on a server. */
export class Game {
  readonly v: Village;
  readonly coll: CollisionWorld;
  /** Glass has its own index: bullets go through it, people do not reach it. */
  readonly glass: CollisionWorld;
  readonly fighters: Fighter[] = [];
  readonly bullets: Bullet[] = [];
  readonly flyers: Flyer[] = [];
  readonly clouds: Cloud[] = [];
  readonly flares: Flare[] = [];
  readonly placed: Placed[] = [];
  readonly targets: TargetState[];
  readonly vehicles: VehicleState[];
  events: GameEvent[] = [];
  tick = 0;
  time = 0;
  hour = 15.5;
  weather: Weather = 'CLEAR';
  /** How wet the ground is, 0-1. */
  wet = 0;
  /** Point where a downed player comes back. */
  home = { x: 0, z: 222, yaw: 0 };
  readonly rng: Rng;
  private nextId = 1;
  /** Who moved each door last. */
  private readonly hand = new Map<number, number>();

  constructor(v: Village, seed = 1) {
    this.v = v;
    this.coll = v.coll;
    this.glass = new CollisionWorld(v.panes.map((p) => p.box), v.coll.half);
    this.rng = new Rng(seed);
    this.targets = v.outside.targets.map((t) => ({ x: t.x, y: t.y, z: t.z, range: t.range, hits: 0, down: 0, back: 0 }));
    this.vehicles = v.vehicles.map((q) => makeVehicle(q.id));
    this.restore();
  }

  /**
   * The village as it was when it was built: every door closed, panels that were blown open back in place, nothing burning or flying any more.
   * Called once at the start, because games of a test share one village, and whenever the player resets it.
   */
  restore(): void {
    const { coll, nav, breaches, doors, fleet } = this.v;
    for (const b of breaches) coll.gone[b.solid] = 0;
    nav.restore();
    fleet.reset();
    for (const f of this.fighters) f.ride = null;
    doors.reset();
    this.hand.clear();
    this.glass.gone.fill(0);
    for (const l of [this.bullets, this.flyers, this.clouds, this.flares, this.placed]) l.length = 0;
    for (const t of this.targets) t.down = t.back = t.hits = 0;
    for (const q of this.vehicles) Object.assign(q, makeVehicle(q.id));
  }

  private id(): number {
    return this.nextId++;
  }

  add(side: Side, name: string, kit: Kit, role: RoleId | null, x: number, z: number, yaw: number, y = this.floor(x, z)): Fighter {
    const f: Fighter = { id: this.id(), side, name, role, kit, core: makeCore(kit, x, y, z), hp: 100, supp: 0, stun: 0, stunMax: 1, wound: 0, shock: 0, shockMax: 1, slow: 0, yaw, pitch: 0, alive: true, since: 0, hurtAt: -99, shotAt: -99, hitYaw: 0, seed: this.rng.next(), brainless: false, ride: null };
    this.fighters.push(f);
    this.events.push({ t: 'spawn', id: f.id });
    return f;
  }
  addBlue(role: RoleId, name: string, x: number, z: number, yaw: number): Fighter {
    return this.add('BLUE', name, kitOf(role), role, x, z, yaw);
  }
  addRed(weapon: WeaponId, name: string, x: number, z: number, yaw: number, y?: number): Fighter {
    return this.add('RED', name, redKit(weapon), null, x, z, yaw, y);
  }
  remove(f: Fighter): void {
    this.giveUp(f);
    this.inputs.delete(f.id);
    const i = this.fighters.indexOf(f);
    if (i >= 0) this.fighters.splice(i, 1);
  }
  fighter(id: number): Fighter | undefined {
    return this.fighters.find((f) => f.id === id);
  }
  /** Walkable height below a point at street level. */
  floor(x: number, z: number): number {
    const t = this.v.terrain.at(x, z);
    return this.coll.ground(x, t + 0.05, z);
  }

  /** New role, weapon or sight. The posture and the place stay, supplies are filled up. */
  equip(f: Fighter, kit: Kit, role: RoleId | null): void {
    const same = f.kit.weapon === kit.weapon && f.role === role;
    f.kit = kit;
    f.role = role;
    if (same) return;
    Object.assign(f.core, supplies(kit), { mode: 0, reloadT: 0, fireT: 0.35, throwT: 0, placeT: 0, bloom: 0, shellSel: 0, nade: f.core.nade });
  }
  resupply(f: Fighter): void {
    Object.assign(f.core, supplies(f.kit));
    f.hp = 100;
  }
  place(f: Fighter, x: number, z: number, yaw: number, y = this.floor(x, z)): void {
    this.giveUp(f);
    Object.assign(f.core, { x, y, z, vx: 0, vy: 0, vz: 0, air: false, tall: eyeHeight(f.core.crouch), sink: 0, sinkV: 0, kp: 0, ky: 0, wp: 0, wy: 0, reloadT: 0, throwT: 0, placeT: 0, climb: null, climbRest: 0 });
    f.yaw = yaw;
    f.pitch = 0;
  }

  step(input: (f: Fighter) => Input): void {
    this.tick++;
    this.time += DT;
    for (const f of this.fighters) {
      const i = f.alive ? input(f) : idleInput(f.yaw);
      this.inputs.set(f.id, i);
      this.stepFighter(f, i);
    }
    this.stepDriving();
    this.v.doors.step(DT, this.touches, this.shut);
    this.stepBullets();
    this.stepFlyers();
    this.stepCharges();
    this.stepRest();
  }

  // ---------------------------------------------------------------- fighters
  private stepFighter(f: Fighter, i: Input): void {
    const c = f.core;
    f.since += DT;
    if (f.role && !f.alive && f.since > RESPAWN_SEC) {
      this.place(f, this.home.x, this.home.z, this.home.yaw);
      this.resupply(f);
      f.alive = true;
      f.since = f.supp = f.stun = f.wound = f.shock = f.slow = 0;
      this.events.push({ t: 'spawn', id: f.id });
    }
    f.stun = Math.max(0, f.stun - DT);
    f.supp = Math.max(0, f.supp - (this.time - f.hurtAt > 1 ? 22 : 9) * DT);
    f.wound = Math.max(0, f.wound - DT);
    f.shock = Math.max(0, f.shock - DT);
    f.slow = Math.max(0, f.slow - DT);
    // A wound keeps bleeding: nothing heals before it is closed.
    if (f.alive && f.hp < 100 && f.wound <= 0 && this.time - f.hurtAt > 5) f.hp = Math.min(100, f.hp + 16 * DT);
    if (f.ride) {
      this.stepRide(f, f.ride, i);
      return;
    }
    const mods = Game.mods(f);
    if (f.alive && this.tick % 4 === f.id % 4) c.rest = this.rests(f, i) ? 1 : 0;
    const use = (i.b & BTN.USE & ~c.prevB) !== 0;
    gazeOf(c, BEFORE);
    const out = stepCore(c, i, f.kit, mods, this.coll);
    gazeOf(c, AFTER);
    f.yaw = i.yaw + AFTER.yaw;
    f.pitch = clamp(i.pitch + AFTER.pitch, -1.5, 1.5);
    if (!f.alive) return;
    if (i.cmd === CMD.DETONATE) this.detonate(f);
    if (use && !this.useDoor(f) && !this.useHint(f)?.can) this.board(f);
    if (out & (OUT.FIRED | OUT.SHELL)) {
      // Rounds leave from the eye and in the direction of the picture that is drawn after this step, before their own recoil.
      AFTER.yaw = c.sy + c.wy;
      AFTER.pitch = c.sp + c.wp;
      const from = between(BEFORE, AFTER, clamp(i.share ?? 1, 0, 1), gaze());
      from.yaw += i.yaw;
      from.pitch = clamp(i.pitch + from.pitch, -1.5, 1.5);
      if (out & OUT.FIRED) this.fire(f, mods, from);
      else {
        const k = (['HE', 'SHELL_SMOKE', 'ILLUM'] as const)[c.shell]!;
        c.shell = -1;
        this.launch(f, k, SHELL_V0, 0, from);
      }
    }
    if (out & OUT.THROW) {
      const from = between(BEFORE, AFTER, clamp(i.share ?? 1, 0, 1), gaze());
      from.yaw += i.yaw;
      from.pitch = clamp(i.pitch + from.pitch, -1.5, 1.5);
      this.throwNade(f, from);
    }
    if (out & OUT.PIN) this.events.push({ t: 'pin', id: f.id });
    if (out & OUT.RELOAD) this.events.push({ t: 'reload', id: f.id, done: false });
    if (out & OUT.LOADED) this.events.push({ t: 'reload', id: f.id, done: true });
    if (out & OUT.EMPTY) this.events.push({ t: 'empty', id: f.id });
    if (out & OUT.STEP) this.events.push({ t: 'step', id: f.id, x: c.x, y: c.y, z: c.z, sprint: c.sprint === 1, crouch: c.crouch === 1 });
    if (out & OUT.LANDED) this.events.push({ t: 'land', id: f.id, hard: (out & OUT.HARD_LANDING) !== 0, quiet: c.crouch === 1, x: c.x, y: c.y, z: c.z });
    if (out & OUT.CLIMB) this.events.push({ t: 'climb', id: f.id, high: c.climb!.high, quiet: c.climb!.quiet, x: c.x, y: c.climb!.top, z: c.z });
    if (out & OUT.HARD_LANDING) this.hurt(f, 24, f.id, 'CHARGE', false, 0);
    this.placeCharge(f, i);
  }

  /** State of a fighter as it acts on moving and aiming. */
  static mods(f: Fighter): Mods {
    // The steps get faster again during the last second and a half.
    return { able: f.alive, suppression: f.supp, stun: clamp(f.stun / f.stunMax, 0, 1), shock: clamp(f.shock / f.shockMax, 0, 1), slow: FRAGMENTS.slow * clamp(f.slow / 1.5, 0, 1) };
  }

  eye(f: Fighter): [number, number, number] {
    const c = f.core;
    return [c.x, c.y + c.tall + c.sink, c.z];
  }

  /** The weapon can lie on something in front that the eyes look over. */
  private rests(f: Fighter, i: Input): boolean {
    const c = f.core;
    if (c.air || c.climb || c.sprint || Math.abs(i.mx) + Math.abs(i.mz) > 0.1) return false;
    const e = eyeHeight(c.crouch);
    const dx = -Math.sin(i.yaw);
    const dz = -Math.cos(i.yaw);
    return this.coll.raycast(c.x, c.y + e - 0.38, c.z, dx, 0, dz, 1.15) < 1.15 && this.coll.raycast(c.x, c.y + e, c.z, dx, 0, dz, 1.6) >= 1.6;
  }

  /** Distance to the first thing on a line of sight, Infinity when there is only sky. */
  private seen(f: Fighter, x: number, y: number, z: number, dx: number, dy: number, dz: number): number {
    let d = this.coll.raycast(x, y, z, dx, dy, dz, FAR_M);
    for (const o of this.fighters) if (o.alive && o.side !== f.side) d = Math.min(d, hitBody(o, x, y, z, dx, dy, dz, d).t);
    if (f.side === 'BLUE') this.plateAt(x, y, z, dx, dy, dz, d, (_, t) => (d = t));
    return d < FAR_M ? d : Number.POSITIVE_INFINITY;
  }
  /** Standing plates of the range on a line, 0.5 x 1.8 m across the lane. */
  private plateAt(x: number, y: number, z: number, dx: number, dy: number, dz: number, max: number, hit: (i: number, d: number) => void): void {
    if (Math.abs(dx) < 1e-6) return;
    this.targets.forEach((t, i) => {
      if (t.down > 0.4) return;
      const k = (t.x - x) / dx;
      if (k < 0 || k > max) return;
      const py = y + dy * k - t.y;
      const pz = z + dz * k - t.z;
      if (Math.abs(pz) >= 0.26 || py <= 0.02 || py >= 1.82 || (py >= 1.42 && Math.abs(pz) >= 0.13)) return;
      max = k;
      hit(i, k);
    });
  }

  /**
   * The barrel lies below and beside the eye. Where something close stands in its way although the eye looks past it, this is the place where a round would end:
   * start of the line, its direction and the distance. Null when the barrel is free.
   */
  barrel(f: Fighter, from: Gaze, far = this.along(f, from)): { x: number; y: number; z: number; dx: number; dy: number; dz: number; d: number } | null {
    const m = muzzle(f.kit, f.core.ads);
    if (!m) return null;
    const p = offset(from, m[0], m[1], 0);
    const l = look(from.yaw, from.pitch);
    const reach = Number.isFinite(far) ? far : ZERO_M;
    const tx = from.x + l[0] * reach - p[0];
    const ty = from.y + l[1] * reach - p[1];
    const tz = from.z + l[2] * reach - p[2];
    const len = Math.sqrt(tx * tx + ty * ty + tz * tz);
    const max = Math.min(len - 0.04, BARREL_M);
    if (max <= 0) return null;
    const [dx, dy, dz] = [tx / len, ty / len, tz / len];
    const d = this.coll.raycast(p[0], p[1], p[2], dx, dy, dz, max);
    return d < max ? { x: p[0], y: p[1], z: p[2], dx, dy, dz, d } : null;
  }
  private along(f: Fighter, from: Gaze): number {
    return this.seen(f, from.x, from.y, from.z, ...look(from.yaw, from.pitch));
  }

  private fire(f: Fighter, mods: Mods, from: Gaze): void {
    const w = WEAPONS[f.kit.weapon];
    f.shotAt = this.time;
    const s = spreadOf(f.core, f.kit, mods, f.core.sb);
    if (w.id === 'RPG') {
      this.launch(f, 'ROCKET', w.v0, s, from);
      return;
    }
    from.yaw += this.rng.gauss() * s;
    from.pitch += this.rng.gauss() * s;
    const far = this.along(f, from);
    // The sight is always set to the distance of what lies behind its mark: the round crosses the line of sight exactly there.
    const up = lay(w.v0, w.drag, from.pitch, Number.isFinite(far) ? far : ZERO_M, LIFE_TICKS);
    const stuck = this.barrel(f, from, far);
    const [dx, dy, dz] = stuck ? [stuck.dx, stuck.dy, stuck.dz] : look(from.yaw, Number.isNaN(up) ? from.pitch : up);
    const { x, y, z } = stuck ?? from;
    const n = w.rounds - f.core.ammo;
    const tracer = w.tracer > 0 && n % w.tracer === 0;
    this.bullets.push({ id: this.id(), by: f.id, side: f.side, weapon: w.id, x, y, z, vx: dx * w.v0, vy: dy * w.v0, vz: dz * w.v0, life: LIFE_TICKS * DT, flown: 0, tracer, whiz: 0 });
    this.events.push({ t: 'shot', id: f.id, weapon: w.id, x, y, z, dx, dy, dz, tracer });
  }

  private stepBullets(): void {
    for (let i = this.bullets.length - 1; i >= 0; i--) if (this.fly(this.bullets[i]!)) this.bullets.splice(i, 1);
  }

  /** Moves one bullet by a tick. Returns true when it is spent. */
  private fly(b: Bullet): boolean {
    const w = WEAPONS[b.weapon];
    const v = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
    const loss = 1 - w.drag * v * DT;
    b.vx *= loss;
    b.vy = b.vy * loss - G * DT;
    b.vz *= loss;
    b.life -= DT;
    const speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
    const len = speed * DT;
    const dx = b.vx / speed;
    const dy = b.vy / speed;
    const dz = b.vz / speed;
    let hit = this.coll.raycast(b.x, b.y, b.z, dx, dy, dz, len);
    const box = hit < len ? this.coll.hitBox : -1;
    const [nx, ny, nz] = [this.coll.nx, this.coll.ny, this.coll.nz];
    // Glass breaks and lets the bullet pass.
    for (let from = 0, n = 0; n < 4; n++) {
      const g = this.glass.count ? this.glass.raycast(b.x + dx * from, b.y + dy * from, b.z + dz * from, dx, dy, dz, hit - from) : hit;
      if (!this.glass.count || g >= hit - from || this.glass.hitBox < 0) break;
      from += g + 0.02;
      this.breakGlass(this.glass.hitBox, b.x + dx * from, b.y + dy * from, b.z + dz * from);
    }
    let who: Fighter | null = null;
    let part: keyof typeof HIT = 'CHEST';
    for (const f of this.fighters) {
      if (!f.alive || f.id === b.by || f.side === b.side) continue;
      const h = hitBody(f, b.x, b.y, b.z, dx, dy, dz, hit);
      if (h.t < hit) {
        hit = h.t;
        who = f;
        part = h.part;
      } else if (h.miss < 1.7 && !(b.whiz & (1 << (f.id & 31)))) {
        b.whiz |= 1 << (f.id & 31);
        f.supp = Math.min(100, f.supp + (w.id === 'MAG' ? 15 : w.id === 'NEGEV' ? 12 : 8));
        this.events.push({ t: 'whiz', id: f.id, x: b.x + dx * h.along, y: b.y + dy * h.along, z: b.z + dz * h.along });
      }
    }
    let plate = -1;
    if (b.side === 'BLUE') {
      this.plateAt(b.x, b.y, b.z, dx, dy, dz, hit, (i, k) => {
        hit = k;
        plate = i;
        who = null;
      });
    }
    b.flown += hit;
    b.x += dx * hit;
    b.y += dy * hit;
    b.z += dz * hit;
    if (plate >= 0) {
      const t = this.targets[plate]!;
      t.hits++;
      t.down = 1;
      t.back = 2.6;
      this.events.push({ t: 'target', i: plate, range: t.range, x: b.x, y: b.y, z: b.z, dx: b.z - t.z, dy: b.y - t.y });
      return true;
    }
    if (who) {
      const dmg = w.damage * HIT[part] * lerp(0.45, 1, clamp(speed / w.v0, 0, 1));
      this.events.push({ t: 'blood', id: who.id, by: b.by, x: b.x, y: b.y, z: b.z, dx, dy, dz, part, dmg });
      this.hurt(who, dmg, b.by, b.weapon, part === 'HEAD', Math.atan2(-dx, -dz));
      return true;
    }
    if (hit < len) {
      let mat: number = box >= 0 ? (this.v.mats[box] ?? MAT.METAL) : MAT.SAND;
      if (box < 0 && this.ground(b.x, b.z, b.y) !== 'SAND') mat = MAT.STONE;
      this.events.push({ t: 'impact', x: b.x, y: b.y, z: b.z, nx, ny, nz, mat, weapon: b.weapon });
      if (box >= 0) this.hitVehicle(box);
      return true;
    }
    return b.life <= 0 || Math.abs(b.x) > this.coll.terrain!.half * 1.4 || Math.abs(b.z) > this.coll.terrain!.half * 1.4;
  }

  private hitVehicle(solid: number): void {
    const s = this.v.fleet.of(solid);
    if (!s?.engine) return;
    const q = this.vehicles[s.id]!;
    if (q.stage >= STAGE.FIRE) return;
    q.engineHits++;
    this.events.push({ t: 'engine', id: s.id, hits: Math.min(q.engineHits, ENGINE_HITS_TO_BURN) });
  }

  breakGlass(id: number, x: number, y: number, z: number): void {
    if (this.glass.gone[id]) return;
    this.glass.gone[id] = 1;
    this.events.push({ t: 'glass', id, x, y, z });
  }

  hurt(f: Fighter, dmg: number, by: number, weapon: Cause, head: boolean, yaw: number): void {
    if (!f.alive || dmg <= 0) return;
    f.hp -= dmg;
    f.hurtAt = this.time;
    f.hitYaw = yaw;
    f.supp = Math.min(100, f.supp + 18);
    if (f.hp > 0) return;
    f.hp = 0;
    f.alive = false;
    f.since = 0;
    this.letGo(f);
    this.events.push({ t: 'down', id: f.id, by, weapon, head });
  }

  // ---------------------------------------------------------------- thrown and launched
  private throwNade(f: Fighter, from: Gaze): void {
    const p = this.inHand(f, from);
    p.id = this.id();
    this.flyers.push(p);
    this.events.push({ t: 'throw', id: f.id, kind: p.kind });
  }
  /**
   * The chosen grenade at the moment the hand lets go of it. It carries the speed of the body besides its own.
   * A wall beside or in front of the thrower keeps the hand back, so a grenade never starts inside or behind one.
   */
  private inHand(f: Fighter, from: Gaze): Flyer {
    const c = f.core;
    const s = Math.sin(from.yaw);
    const q = Math.cos(from.yaw);
    const hx = q * HAND.right - s * HAND.forward;
    const hz = -s * HAND.right - q * HAND.forward;
    const far = Math.sqrt(hx * hx + HAND.up * HAND.up + hz * hz);
    const clear = this.coll.raycast(from.x, from.y, from.z, hx / far, HAND.up / far, hz / far, far + HAND.free);
    const k = clamp((clear - HAND.free) / far, 0, 1);
    const [dx, dy, dz] = look(from.yaw + Math.atan((HAND.right * k) / HAND.crossM), clamp(from.pitch + THROW.lift, -1.2, 1.35));
    const v = THROW.speed * (c.crouch ? THROW.crouched : 1);
    return {
      id: 0, kind: (['FRAG', 'SMOKE', 'STUN'] as const)[c.nade]!, by: f.id, side: f.side, x: from.x + hx * k, y: from.y + HAND.up * k, z: from.z + hz * k,
      vx: dx * v + c.vx, vy: dy * v + (c.air ? c.vy : 0), vz: dz * v + c.vz, t: GRENADES[c.nade]!.fuseSec, rest: false,
    };
  }
  /** Way of the chosen grenade, or of the round in the launcher, if it were let go in this moment. Null when there is none. */
  predict(f: Fighter, from: Gaze, launcher: boolean, out: Flight): Flight | null {
    const c = f.core;
    if (launcher ? c.shell < 0 : c.nades[c.nade]! <= 0) return null;
    const p = launcher ? this.inTube(f, (['HE', 'SHELL_SMOKE', 'ILLUM'] as const)[c.shell]!, SHELL_V0, from.yaw, from.pitch, from) : this.inHand(f, from);
    out.kind = p.kind;
    out.hit = null;
    out.path.set([p.x, p.y, p.z]);
    out.n = 1;
    const most = out.path.length / 3;
    for (let ticks = 1; ; ticks++) {
      const lies = p.rest;
      const opens = launcher && !this.motor(p);
      const bang = opens || lies ? 0 : this.move(p, launcher ? 0 : BOUNCE.back, launcher ? 1 : BOUNCE.slide);
      if (!launcher) p.t -= DT;
      if (bang > 0 && !out.hit) out.hit = { ...this.touched, t: ticks * DT, n: out.n };
      if (out.n < most && !lies) out.path.set([p.x, p.y, p.z], out.n++ * 3);
      if (launcher ? opens || bang > 0 || ticks > 300 : p.t <= 0) {
        out.end = { x: p.x, y: p.y, z: p.z, t: ticks * DT };
        break;
      }
    }
    out.danger = p.kind === 'FRAG' || p.kind === 'HE' ? this.threat(f, p.kind, p.x, p.y + (launcher ? 0.12 : 0.1), p.z) : 0;
    return out;
  }
  /** What a blast at a place would do to someone: 0 = nothing, 1 = wound, 2 = kill. */
  private threat(f: Fighter, kind: 'FRAG' | 'HE', x: number, y: number, z: number): 0 | 1 | 2 {
    const d = apart(f, x, y, z);
    return d > REACH[kind].people || !this.open(f, x, y + 0.05, z) ? 0 : d <= FRAGMENTS.lethalM ? 2 : 1;
  }

  private launch(f: Fighter, kind: FlyKind, v0: number, spread: number, from: Gaze): void {
    const yaw = from.yaw + this.rng.gauss() * spread;
    const pitch = from.pitch + this.rng.gauss() * spread;
    f.shotAt = this.time;
    const p = this.inTube(f, kind, v0, yaw, pitch, from);
    p.id = this.id();
    this.flyers.push(p);
    const k = 0.8 / Math.sqrt(p.vx * p.vx + p.vy * p.vy + p.vz * p.vz);
    this.events.push({ t: 'launch', id: f.id, kind, x: p.x + p.vx * k, y: p.y + p.vy * k, z: p.z + p.vz * k });
  }
  /** A rocket or a 40 mm round at the moment it is fired. */
  private inTube(f: Fighter, kind: FlyKind, v0: number, yaw: number, pitch: number, from: Gaze): Flyer {
    let [x, y, z] = [from.x, from.y - 0.05, from.z];
    let dir = look(yaw, kind === 'ROCKET' ? pitch + 0.012 : pitch);
    const m = kind === 'ROCKET' || kind === 'ILLUM' ? null : muzzle(f.kit, f.core.ads);
    if (m) {
      // From the tube below the barrel, in an arc to the point behind the mark. Without one, or out of reach, as far as the leaf sight is set.
      const seen = this.along(f, from);
      [x, y, z] = offset(from, m[0], m[1] - TUBE_M, 0);
      for (const far of [seen, ZERO_M]) {
        if (far < 1 || !Number.isFinite(far)) continue;
        const l = look(from.yaw, from.pitch);
        const tx = from.x + l[0] * far - x;
        const ty = from.y + l[1] * far - y;
        const tz = from.z + l[2] * far - z;
        const flat = Math.hypot(tx, tz);
        pitch = lay(v0, 0, Math.atan2(ty, flat), Math.hypot(flat, ty), 9 / DT);
        if (Number.isNaN(pitch)) continue;
        dir = look(Math.atan2(-tx, -tz), pitch);
        break;
      }
    }
    const [dx, dy, dz] = dir;
    return { id: 0, kind, by: f.id, side: f.side, x, y, z, vx: dx * v0, vy: dy * v0, vz: dz * v0, t: 0, rest: false };
  }

  /** First surface that the last step of a flight has touched. */
  private readonly touched: Contact = { x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, box: -1 };
  /** One tick of flight with bounces. Returns the speed of an impact, 0 when nothing was hit. */
  private move(p: Flyer, bounce: number, slide: number): number {
    p.vy -= G * DT;
    let left = DT;
    let bang = 0;
    let first = true;
    for (let n = 0; n < 3 && left > 1e-4; n++) {
      const v = Math.sqrt(p.vx * p.vx + p.vy * p.vy + p.vz * p.vz);
      if (v < 1e-3) break;
      const dx = p.vx / v;
      const dy = p.vy / v;
      const dz = p.vz / v;
      const len = v * left;
      const t = this.coll.raycast(p.x, p.y, p.z, dx, dy, dz, len + THICK);
      if (t >= len + THICK) {
        p.x += dx * len;
        p.y += dy * len;
        p.z += dz * len;
        break;
      }
      const { nx, ny, nz } = this.coll;
      if (first) Object.assign(this.touched, { x: p.x + dx * t, y: p.y + dy * t, z: p.z + dz * t, nx, ny, nz, box: this.coll.hitBox });
      first = false;
      const go = Math.max(0, t - THICK);
      p.x += dx * go;
      p.y += dy * go;
      p.z += dz * go;
      left -= go / v;
      const vn = p.vx * nx + p.vy * ny + p.vz * nz;
      bang = Math.max(bang, -vn);
      p.vx = (p.vx - nx * vn) * (1 - slide) - nx * vn * bounce;
      p.vy = (p.vy - ny * vn) * (1 - slide) - ny * vn * bounce;
      p.vz = (p.vz - nz * vn) * (1 - slide) - nz * vn * bounce;
      if (ny > 0.6 && Math.abs(vn) < 1.2 && p.vx * p.vx + p.vz * p.vz < 0.35) {
        p.rest = true;
        p.vx = p.vy = p.vz = 0;
        break;
      }
    }
    return bang;
  }

  private stepFlyers(): void {
    for (let i = this.flyers.length - 1; i >= 0; i--) {
      const p = this.flyers[i]!;
      if (this.stepFlyer(p)) this.flyers.splice(i, 1);
    }
  }
  private stepFlyer(p: Flyer): boolean {
    if (p.kind === 'FRAG' || p.kind === 'SMOKE' || p.kind === 'STUN') {
      p.t -= DT;
      if (!p.rest) {
        this.smash(p);
        const v = this.move(p, BOUNCE.back, BOUNCE.slide);
        if (v > 1) this.events.push({ t: 'bounce', kind: p.kind, x: p.x, y: p.y, z: p.z, v });
      }
      if (p.t > 0) return false;
      if (p.kind === 'FRAG') this.blast('FRAG', p.x, p.y + 0.1, p.z, p.by);
      else if (p.kind === 'STUN') this.stun(p);
      else this.smoke(p.x, p.y, p.z, GRENADES[1]!.radiusM, GRENADES[1]!.durationSec!);
      return true;
    }
    if (!this.motor(p)) {
      this.flares.push({ id: this.id(), x: p.x, y: p.y, z: p.z, t: 0, life: SHELLS[2]!.durationSec! });
      this.events.push({ t: 'flare', id: this.nextId - 1, x: p.x, y: p.y, z: p.z, life: SHELLS[2]!.durationSec! });
      return true;
    }
    const v = Math.sqrt(p.vx * p.vx + p.vy * p.vy + p.vz * p.vz);
    const who = this.bodyOnPath(p, v * DT);
    this.smash(p);
    const bang = who ? 1 : this.move(p, 0, 1);
    if (bang <= 0) return p.t > 9 || p.y < -20;
    if (p.kind === 'HE' || p.kind === 'ROCKET') this.blast(p.kind, p.x, p.y + 0.12, p.z, p.by);
    else if (p.kind === 'SHELL_SMOKE') this.smoke(p.x, p.y, p.z, SHELLS[1]!.radiusM!, SHELLS[1]!.durationSec!);
    else this.events.push({ t: 'bounce', kind: p.kind, x: p.x, y: p.y, z: p.z, v: bang });
    return true;
  }
  /** What drives something that was launched during a tick, before it moves. False where an illumination round opens. */
  private motor(p: Flyer): boolean {
    p.t += DT;
    if (p.kind === 'ROCKET') {
      // The motor pushes for a moment after the launch.
      const v = Math.sqrt(p.vx * p.vx + p.vy * p.vy + p.vz * p.vz);
      const push = p.t < 0.75 ? 230 * DT : 0;
      p.vx += (p.vx / v) * push;
      p.vy += (p.vy / v) * push + G * DT * 0.82;
      p.vz += (p.vz / v) * push;
    }
    return p.kind !== 'ILLUM' || (p.y - this.v.terrain.at(p.x, p.z) <= SHELLS[2]!.openHeightM! && (p.vy >= 2 || p.t <= 0.5));
  }
  private smash(p: Flyer): void {
    if (!this.glass.count) return;
    const v = Math.sqrt(p.vx * p.vx + p.vy * p.vy + p.vz * p.vz);
    if (v < 2) return;
    if (this.glass.raycast(p.x, p.y, p.z, p.vx / v, p.vy / v, p.vz / v, v * DT) < v * DT && this.glass.hitBox >= 0) this.breakGlass(this.glass.hitBox, p.x, p.y, p.z);
  }
  private bodyOnPath(p: Flyer, len: number): Fighter | null {
    const v = Math.sqrt(p.vx * p.vx + p.vy * p.vy + p.vz * p.vz);
    if (p.t < 0.05 || v < 1) return null;
    for (const f of this.fighters) {
      if (!f.alive || f.side === p.side) continue;
      const h = hitBody(f, p.x, p.y, p.z, p.vx / v, p.vy / v, p.vz / v, len);
      if (h.t >= len) continue;
      p.x += (p.vx / v) * h.t;
      p.y += (p.vy / v) * h.t;
      p.z += (p.vz / v) * h.t;
      return f;
    }
    return null;
  }

  /** How much of a body is in view of a blast, 0-1. */
  private exposed(f: Fighter, x: number, y: number, z: number): number {
    const c = f.core;
    const h = statureOf(c);
    let n = 0;
    for (const k of [0.2, 0.6, 0.92]) if (this.coll.clear(x, y, z, c.x, c.y + h * k, c.z)) n++;
    return n / 3;
  }

  /** True when at least one part of the body can be reached by fragments in a straight line. Only cover that hides all of it helps. */
  private open(f: Fighter, x: number, y: number, z: number): boolean {
    const c = f.core;
    const h = statureOf(c);
    const flat = Math.hypot(c.x - x, c.z - z) || 1;
    const sx = -(c.z - z) / flat;
    const sz = (c.x - x) / flat;
    for (const s of BODY_SIDE) for (const k of BODY_AT) if (this.coll.clear(x, y, z, c.x + sx * s, c.y + h * k, c.z + sz * s)) return true;
    return false;
  }
  /** Hand grenade or explosive 40 mm round: friend, enemy and thrower alike. */
  private fragments(kind: 'FRAG' | 'HE', x: number, y: number, z: number, by: number): void {
    const { lethalM, damage, curve, woundSec, shockSec, slowSec } = FRAGMENTS;
    const rim = REACH[kind].people;
    for (const f of this.fighters) {
      if (!f.alive) continue;
      const c = f.core;
      const d = apart(f, x, y, z);
      if (d > rim) continue;
      f.supp = Math.min(100, f.supp + 70 * (1 - d / rim) + 12);
      if (!this.open(f, x, y + 0.05, z)) continue;
      const k = clamp((rim - d) / (rim - lethalM), 0, 1);
      const dead = d <= lethalM;
      const dmg = dead ? Math.max(100, f.hp) : lerp(damage[0], damage[1], k ** curve);
      if (!dead) {
        f.wound = Math.max(f.wound, lerp(woundSec[0], woundSec[1], k));
        f.shock = Math.max(f.shock, lerp(shockSec[0], shockSec[1], k));
        f.shockMax = Math.max(shockSec[1] * 0.6, f.shock);
        f.slow = Math.max(f.slow, lerp(slowSec[0], slowSec[1], k));
      }
      this.events.push({ t: 'fragments', id: f.id, by, kind, d, dmg, k: dead ? 1 : k });
      this.hurt(f, dmg, by, kind, false, Math.atan2(-(c.x - x), -(c.z - z)));
    }
  }

  blast(kind: 'FRAG' | 'HE' | 'ROCKET' | 'CHARGE', x: number, y: number, z: number, by: number): void {
    const reach = REACH[kind];
    this.events.push({ t: 'boom', kind, x, y, z, r: reach.people });
    if (kind === 'FRAG' || kind === 'HE') this.fragments(kind, x, y, z, by);
    else this.pressure(kind, x, y, z, by);
    for (let i = 0; i < this.targets.length; i++) {
      const t = this.targets[i]!;
      if (t.down < 0.4 && Math.hypot(t.x - x, t.z - z) <= reach.plates) {
        t.down = 1;
        t.back = 2.6;
        t.hits++;
        this.events.push({ t: 'target', i, range: t.range, x: t.x, y: t.y + 1, z: t.z, dx: 0, dy: 1 });
      }
    }
    // Glass in the pressure wave.
    for (const p of this.v.panes) {
      const q = p.box;
      const px = (q.x0 + q.x1) / 2;
      const py = (q.y0 + q.y1) / 2;
      const pz = (q.z0 + q.z1) / 2;
      if (!this.glass.gone[p.id] && Math.hypot(px - x, py - y, pz - z) < reach.glass) this.breakGlass(p.id, px, py, pz);
    }
    // Vehicles: only a blast on or right next to them counts.
    for (const q of this.vehicles) if (this.v.fleet.distance(q.id, x, y, z) < reach.vehicle) q.blasted = true;
  }
  /** Rockets of the opponents and breaching charges. The side that set them off is spared, except for the one who did it. */
  private pressure(kind: 'ROCKET' | 'CHARGE', x: number, y: number, z: number, by: number): void {
    const b = BLAST[kind];
    const from = this.fighter(by);
    for (const f of this.fighters) {
      if (!f.alive || (from && from !== f && from.side === f.side)) continue;
      const c = f.core;
      const d = Math.hypot(c.x - x, c.y + 0.9 - y, c.z - z);
      if (d < b.r * 2.6) f.supp = Math.min(100, f.supp + 70 * (1 - d / (b.r * 2.6)) + 12);
      if (d >= b.r) continue;
      const open = this.exposed(f, x, y, z);
      const k = Math.pow(1 - d / b.r, 1.25);
      this.hurt(f, b.max * k * Math.max(open, b.behind), by, kind, false, Math.atan2(-(c.x - x), -(c.z - z)));
    }
  }

  private stun(p: Flyer): void {
    const g = GRENADES[2]!;
    this.events.push({ t: 'boom', kind: 'STUN', x: p.x, y: p.y + 0.1, z: p.z, r: g.radiusM });
    for (const f of this.fighters) {
      const [ex, ey, ez] = this.eye(f);
      const d = Math.hypot(ex - p.x, ey - p.y, ez - p.z);
      if (!f.alive || d > g.radiusM * 1.6 || (f.side === p.side && f.id !== p.by)) continue;
      const sees = this.coll.clear(p.x, p.y + 0.15, p.z, ex, ey, ez);
      // Looking away and distance help, a wall in between nearly takes the effect away.
      const facing = Math.cos(angDiff(f.yaw, Math.atan2(-(p.x - ex), -(p.z - ez))));
      const k = clamp(1.25 - d / (g.radiusM * 1.3), 0, 1) * (sees ? 0.62 + 0.38 * facing : 0.16);
      if (k < 0.08) continue;
      f.stun = Math.max(f.stun, g.durationSec! * k);
      f.stunMax = Math.max(0.6, f.stun);
      f.supp = Math.min(100, f.supp + 60 * k);
      this.events.push({ t: 'stunned', id: f.id, k });
    }
  }

  smoke(x: number, y: number, z: number, r: number, life: number): void {
    const c = { id: this.id(), x, y: y + r * 0.32, z, r, t: 0, life };
    this.clouds.push(c);
    this.events.push({ t: 'smoke', id: c.id, x, y, z, r, life });
  }
  /** Radius of a cloud over its life: fills in two seconds, thins out at the end. */
  static cloudRadius(c: Cloud): number {
    return c.r * Math.min(1, 0.25 + c.t * 0.42) * clamp((c.life - c.t) / 3, 0, 1);
  }
  /** True when smoke hides one point from the other. */
  smokeBlocks(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
    let deep = 0;
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
    for (const c of this.clouds) {
      const r = Game.cloudRadius(c);
      if (r < 0.4) continue;
      const t = clamp(((c.x - ax) * dx + (c.y - ay) * dy + (c.z - az) * dz) / (len * len), 0, 1);
      const d2 = (ax + dx * t - c.x) ** 2 + ((ay + dy * t - c.y) * 1.25) ** 2 + (az + dz * t - c.z) ** 2;
      if (d2 < r * r) deep += 2 * Math.sqrt(r * r - d2);
    }
    return deep > 2.2;
  }

  // ---------------------------------------------------------------- doors
  /** The door that someone could open or close: in reach, in front of them and in sight. */
  doorHint(f: Fighter): DoorHint | null {
    const c = f.core;
    if (!f.alive || f.ride || c.air || c.climb) return null;
    const [ex, ey, ez] = this.eye(f);
    // The leaf in the middle of the picture comes first.
    const [lx, ly, lz] = look(f.yaw, f.pitch);
    const far = DOOR_REACH / Math.max(0.35, Math.cos(f.pitch));
    const seen = this.coll.raycast(ex, ey, ez, lx, ly, lz, far) < far ? this.v.doors.of(this.coll.hitBox) : null;
    if (seen) return { door: seen, open: seen.to !== 0 };
    let best: Door | null = null;
    let bestD = Infinity;
    for (const q of this.v.doors.list) {
      if (Math.abs(q.x - c.x) > 3.2 || Math.abs(q.z - c.z) > 3.2 || Math.abs(q.y - c.y) > 1) continue;
      for (const s of q.leaves) {
        // Nearest place on the leaf at a height that a hand gets to, a finger's width in front of it.
        const wx = c.x - s.x;
        const wz = c.z - s.z;
        const px = clamp(s.c * wx - s.s * wz, -s.hx, s.hx);
        const pz = clamp(s.s * wx + s.c * wz, -s.hz, s.hz);
        const tx = s.x + s.c * px + s.s * pz;
        const tz = s.z - s.s * px + s.c * pz;
        const d = Math.hypot(tx - c.x, tz - c.z);
        if (d > DOOR_REACH || d >= bestD) continue;
        const mx = s.x - c.x;
        const mz = s.z - c.z;
        if (Math.min(Math.abs(angDiff(f.yaw, Math.atan2(c.x - tx, c.z - tz))), Math.abs(angDiff(f.yaw, Math.atan2(-mx, -mz)))) > 0.62) continue;
        const k = 1 - 0.04 / Math.max(d, 0.05);
        if (!this.coll.clear(ex, ey, ez, c.x + (tx - c.x) * k, q.y + 1.1, c.z + (tz - c.z) * k)) continue;
        best = q;
        bestD = d;
      }
      // Leaves that stand open leave the middle free: looking back at the doorway is enough to close it.
      const d = Math.hypot(q.x - c.x, q.z - c.z);
      if (q.to && d < DOOR_REACH && d > 0.5 && d < bestD && Math.abs(angDiff(f.yaw, Math.atan2(c.x - q.x, c.z - q.z))) < 0.5 && this.coll.clear(ex, ey, ez, q.x, q.y + 1.1, q.z)) {
        best = q;
        bestD = d;
      }
    }
    return best && { door: best, open: best.to !== 0 };
  }
  private useDoor(f: Fighter): boolean {
    const h = this.doorHint(f);
    if (h) this.swing(h.door, f, f.core.crouch === 1);
    return h !== null;
  }
  /** Opens a closed door away from the person and closes an open one. */
  swing(q: Door, f: Fighter, quiet: boolean): void {
    this.v.doors.swing(q, f.core.x, f.core.z, quiet);
    this.hand.set(q.id, f.id);
    this.events.push({ t: 'door', id: q.id, by: f.id, act: q.to ? 'OPEN' : 'CLOSE', quiet, x: q.x, y: q.y + 1.1, z: q.z });
  }
  /** Closed door right in front of someone who walks along dx, dz. */
  doorAhead(x: number, y: number, z: number, dx: number, dz: number): Door | null {
    for (const q of this.v.doors.list) {
      if (q.to || Math.abs(q.x - x) > 2 || Math.abs(q.z - z) > 2 || Math.abs(q.y - y) > 1) continue;
      const toward = dx * q.nx + dz * q.nz;
      const away = (x - q.x) * q.nx + (z - q.z) * q.nz;
      if (Math.abs(toward) < 0.3 || Math.abs(away) > 1.5 || toward * away >= 0) continue;
      // Where the way crosses the doorway.
      const k = -away / toward;
      if (Math.abs((x + dx * k - q.x) * q.nz - (z + dz * k - q.z) * q.nx) < 0.8) return q;
    }
    return null;
  }
  /** Somebody stands in the way of a leaf. Whoever pulls it open towards themselves steps back with it. */
  private readonly touches = (s: Solid, q: Door): boolean => {
    for (const f of this.fighters) {
      const c = f.core;
      const h = statureOf(c);
      if (!f.alive || f.ride || c.y >= s.y1 || c.y + h <= s.y0 || this.coll.depthIn(s, c.x, c.z, RADIUS - 0.03) <= 0) continue;
      if (q.to && this.hand.get(q.id) === f.id) {
        this.coll.move(c, 0, 0, RADIUS, h);
        if (this.coll.depthIn(s, c.x, c.z, RADIUS - 0.03) <= 0) continue;
      }
      return true;
    }
    return this.v.fleet.touches(s);
  };
  private readonly shut = (q: Door): void => {
    this.events.push({ t: 'door', id: q.id, by: this.hand.get(q.id) ?? 0, act: 'SHUT', quiet: q.quiet, x: q.x, y: q.y + 1.1, z: q.z });
  };

  // ---------------------------------------------------------------- vehicles
  /** Vehicle whose driver's door is in reach, in front of somebody and in sight. */
  rideHint(f: Fighter): RideHint | null {
    const c = f.core;
    if (!f.alive || f.ride || c.air || c.climb) return null;
    for (const d of this.v.fleet.list) {
      if (Math.abs(d.at.x - c.x) > 4 || Math.abs(d.at.z - c.z) > 4 || Math.abs(d.at.y - c.y) > 1.2) continue;
      const [x, , z] = into(d.at, c.x, c.y, c.z);
      const yaw = f.yaw - yawOf(d.at);
      if (!canReach(x, z, -Math.sin(yaw), -Math.cos(yaw)) || Math.abs(speedOf(d)) > 0.5) continue;
      const [ex, ey, ez] = this.eye(f);
      if (!this.coll.clear(ex, ey, ez, ...place(d.at, -1.02, 1.05, clamp(z, -0.4, 0.1)))) continue;
      return { vehicle: d.id, why: this.vehicles[d.id]!.stage >= STAGE.FIRE ? 'FIRE' : d.driver ? 'TAKEN' : this.roomBeside(d) ? '' : 'ROOM' };
    }
    return null;
  }
  /** Place to stand beside the driver's door, null when there is none or when the door cannot swing open. */
  private roomBeside(d: Drive): { x: number; y: number; z: number } | null {
    for (let x = -1.14; x > -1.75; x -= 0.29)
      for (let z = -0.73; z < 0; z += 0.24) {
        const [wx, wy, wz] = place(d.at, x, 0.1, z);
        if (this.coll.blocked(wx, wy, wz, 0.13, 1.5)) return null;
      }
    return this.beside(d, NEXT_TO);
  }
  /** First free place for the feet out of several, given in the axes of the vehicle. */
  private beside(d: Drive, places: readonly (readonly [number, number])[]): { x: number; y: number; z: number } | null {
    for (const [a, b] of places) {
      const [x, h, z] = place(d.at, a, 0, b);
      const y = this.coll.ground(x, h + 0.1, z);
      if (Math.abs(y - h) < 0.55 && !this.coll.blocked(x, y, z, 0.34, 1.8)) return { x, y, z };
    }
    return null;
  }
  /** Somebody begins to get in. Everything until they sit is a matter of time and can be called off. */
  board(f: Fighter): boolean {
    const h = this.rideHint(f);
    if (!h || h.why) return false;
    const c = f.core;
    f.ride = { vehicle: h.vehicle, phase: 'enter', t: 0, back: false, leaving: false, x: c.x, y: c.y, z: c.z, yaw: f.yaw };
    this.v.fleet.list[h.vehicle]!.driver = f.id;
    Object.assign(c, { vx: 0, vz: 0, ads: 0, sprint: 0, throwT: 0, placeT: 0, reloadT: 0 });
    this.tell(f, 'BEGIN');
    return true;
  }
  private tell(f: Fighter, act: Extract<GameEvent, { t: 'ride' }>['act']): void {
    const { vehicle } = f.ride!;
    const [x, y, z] = place(this.v.fleet.list[vehicle]!.at, -0.9, 0.95, -0.1);
    this.events.push({ t: 'ride', id: f.id, vehicle, act, x, y, z });
  }
  /** Nobody is at the wheel any more: the engine stops, the lamps go out with it. */
  private letGo(f: Fighter): void {
    const d = f.ride && this.v.fleet.list[f.ride.vehicle]!;
    if (d?.driver !== f.id) return;
    d.driver = 0;
    this.kill(d);
  }
  private kill(d: Drive): void {
    if (d.engine === 'OFF') return;
    stop(d);
    this.events.push({ t: 'ignition', vehicle: d.id, state: 'OFF', x: d.at.x, y: d.at.y + 0.9, z: d.at.z });
  }
  /** Ends a ride at once, for somebody who is put somewhere else. */
  private giveUp(f: Fighter): void {
    this.letGo(f);
    f.ride = null;
  }
  /** One step of getting in, driving or getting out. */
  private stepRide(f: Fighter, r: Ride, i: Input): void {
    const c = f.core;
    const d = this.v.fleet.list[r.vehicle]!;
    const use = (i.b & BTN.USE & ~c.prevB) !== 0;
    c.prevB = i.b;
    f.yaw = i.yaw;
    f.pitch = clamp(i.pitch, -1.5, 1.5);
    if (!f.alive) return;
    c.stamina = Math.min(100, c.stamina + 15 * DT);
    c.kp = c.ky = c.wp = c.wy = c.bloom = c.ads = c.sink = c.sinkV = 0;
    const burns = this.vehicles[r.vehicle]!.stage >= STAGE.FIRE;
    if (r.phase === 'seat') {
      r.t += DT;
      if (use) r.leaving = !r.leaving;
      if (r.leaving && Math.abs(speedOf(d)) < 0.35) {
        const p = this.roomBeside(d);
        r.leaving = false;
        if (p) {
          Object.assign(r, p, { phase: 'exit', t: 0, back: false, yaw: yawOf(d.at) + EXIT_YAW });
          this.kill(d);
        } else {
          // Nobody stays in a burning vehicle because a wall blocks the door.
          const other = burns ? this.beside(d, AWAY) : null;
          if (other) {
            Object.assign(r, other);
            this.tell(f, 'ESCAPE');
            this.stepOut(f, r);
            return;
          }
          this.tell(f, 'STUCK');
        }
      }
    } else {
      const { phase } = r;
      const end = phase === 'enter' ? ENTER_SEC : EXIT_SEC;
      // Pressing again or pulling back calls it off, pressing once more goes on. Nobody gets into a burning vehicle.
      if (use) r.back = !r.back;
      else if (phase === 'enter' && (i.mz < -0.5 || burns)) r.back = true;
      const was = r.t;
      r.t = clamp(r.t + (r.back ? -BACK_RATE : 1) * DT, 0, end);
      for (const q of cues(phase, was, r.t)) this.tell(f, q);
      if (r.back ? r.t <= 0 : r.t >= end - 1e-9) {
        if ((phase === 'enter') === r.back) {
          this.tell(f, 'OUT');
          this.stepOut(f, r);
          return;
        }
        Object.assign(r, { phase: 'seat', t: 0, back: false, leaving: false });
        this.tell(f, 'SEATED');
        if (!burns) this.turnKey(d);
      }
    }
    // The body goes along with the vehicle.
    const k = seatAt(r.phase, r.t);
    const [x, y, z] = place(d.at, SEAT.x, SEAT.y, SEAT.z);
    Object.assign(c, { x: lerp(r.x, x, k), y: lerp(r.y, y, k), z: lerp(r.z, z, k), vx: 0, vy: 0, vz: 0, air: false, crouch: k > 0.5 ? 1 : 0, tall: lerp(eyeHeight(0), SEAT.eye, k) });
  }
  /** Somebody stands on the ground beside the vehicle again. */
  private stepOut(f: Fighter, r: Ride): void {
    const c = f.core;
    this.giveUp(f);
    Object.assign(c, { x: r.x, y: r.y, z: r.z, vx: 0, vy: 0, vz: 0, air: false, crouch: 0, tall: eyeHeight(0) });
    // Something may have come to stand here in the meantime.
    this.coll.move(c, 0, 0, RADIUS, statureOf(c));
    c.y = this.coll.ground(c.x, c.y + 0.1, c.z);
  }
  private turnKey(d: Drive): void {
    start(d);
    this.events.push({ t: 'ignition', vehicle: d.id, state: 'CRANK', x: d.at.x, y: d.at.y + 0.9, z: d.at.z });
  }
  /** What the driver of a vehicle does with it. A driver who wants to get out brakes first. */
  private pedals(d: Drive): Pedals {
    const f = d.driver ? this.fighter(d.driver) : undefined;
    const i = f && this.inputs.get(f.id);
    if (!f?.alive || f.ride?.phase !== 'seat' || !i) return NO_PEDALS;
    const v = speedOf(d);
    // Only the brake: below walking pace the same pedal would already change into the other direction.
    if (f.ride.leaving) return { go: v > 1.2 ? -1 : v < -1.2 ? 1 : 0, steer: -i.mx, hand: Math.abs(v) < 2 };
    return { go: i.mz, steer: -i.mx, hand: (i.b & BTN.JUMP) !== 0 };
  }
  private readonly inputs = new Map<number, Input>();
  private stepDriving(): void {
    const { fleet } = this.v;
    const before = fleet.list.map((d) => d.engine);
    for (const d of fleet.list) {
      const { stage } = this.vehicles[d.id]!;
      if (stage >= STAGE.FIRE) this.kill(d);
      else if (d.driver && d.engine === 'OFF') {
        // Stalled: the throttle turns the key again.
        const f = this.fighter(d.driver);
        const i = f && this.inputs.get(f.id);
        if (i && f.ride?.phase === 'seat' && !f.ride.leaving && f.ride.t > 1 && Math.abs(i.mz) > 0.3 && Math.abs(speedOf(d)) < 1) this.turnKey(d);
      }
    }
    fleet.step({ coll: this.coll, wet: this.wet, kind: (x, z, y) => this.ground(x, z, y) }, (d) => this.pedals(d), (id) => ENGINE_POWER[this.vehicles[id]!.stage]!, (d) => this.after(d));
    fleet.list.forEach((d, k) => {
      if (d.engine === before[k]) return;
      const [x, y, z] = [d.at.x, d.at.y + 0.9, d.at.z];
      if (d.engine === 'RUN' || (d.engine === 'OFF' && before[k] !== 'OFF' && d.crash > 0)) this.events.push({ t: 'ignition', vehicle: d.id, state: d.engine, x, y, z });
    });
  }
  /** What a vehicle that has just moved does to people, doors and its own driver. */
  private after(d: Drive): void {
    const { fleet, doors, nav, vehicles } = this.v;
    if (fleet.left(d.id)) {
      const q = vehicles[d.id]!;
      for (const s of [q.engine, ...q.body]) nav.refresh(this.coll, this.v.boxes[s]!);
    }
    const driver = d.driver ? this.fighter(d.driver) : undefined;
    if (d.crash > 0.8) {
      this.events.push({ t: 'crash', vehicle: d.id, v: d.crash, x: d.crashAt[0], y: d.crashAt[1], z: d.crashAt[2] });
      if (driver && d.crash > CRASH.driver) this.hurt(driver, (d.crash - CRASH.driver) * 7, driver.id, 'VEHICLE', false, yawOf(d.at));
    }
    if (!fleet.moved(d.id)) return;
    for (const f of this.fighters) {
      const c = f.core;
      if (!f.alive || f.ride || Math.abs(c.x - d.at.x) > 4 || Math.abs(c.z - d.at.z) > 4 || fleet.distance(d.id, c.x, c.y + 0.9, c.z) >= RADIUS) continue;
      const v = Math.hypot(d.vx - c.vx, d.vz - c.vz);
      this.coll.move(c, 0, 0, RADIUS, statureOf(c));
      if (v > CRASH.people && this.time - f.hurtAt > 0.5) this.hurt(f, (v - 2) * 11, driver?.id ?? f.id, 'VEHICLE', false, Math.atan2(-d.vx, -d.vz));
    }
    // Leaves that stand open are pushed shut, they do not hold up a vehicle.
    if (Math.hypot(d.vx, d.vz) > 0.1) for (const q of doors.list) if (q.at && q.to && Math.abs(q.x - d.at.x) < 5 && Math.abs(q.z - d.at.z) < 5 && q.leaves.some((s) => fleet.touches(s, d.id))) doors.shove(q);
  }

  // ---------------------------------------------------------------- breaching
  /** The breachable panel within reach that the fighter looks at. */
  reach(f: Fighter): Breach | null {
    const c = f.core;
    let best: Breach | null = null;
    let bestD: number = CHARGE.reachM;
    for (const b of this.v.breaches) {
      if (this.coll.gone[b.solid]) continue;
      const x = clamp(c.x, b.box.x0, b.box.x1);
      const z = clamp(c.z, b.box.z0, b.box.z1);
      const d = Math.hypot(x - c.x, z - c.z);
      if (d >= bestD || Math.abs(c.y - b.box.y0) > 1.6) continue;
      const mx = (b.box.x0 + b.box.x1) / 2 - c.x;
      const mz = (b.box.z0 + b.box.z1) / 2 - c.z;
      if (Math.abs(angDiff(f.yaw, Math.atan2(-mx, -mz))) > 1.05) continue;
      best = b;
      bestD = d;
    }
    return best;
  }
  useHint(f: Fighter): UseHint | null {
    const breach = this.reach(f);
    if (!breach) return null;
    const why = !f.kit.charges ? 'ROLE' : this.placed.some((p) => p.breach === breach.id) ? 'ARMED' : f.core.charges <= 0 ? 'EMPTY' : '';
    return { breach, can: why === '', why };
  }
  private placeCharge(f: Fighter, i: Input): void {
    const c = f.core;
    if (!(i.b & BTN.USE)) {
      c.placeT = 0;
      return;
    }
    const h = this.useHint(f);
    if (!h?.can || c.throwT !== 0 || c.climb) {
      c.placeT = 0;
      return;
    }
    c.placeT += DT;
    if (c.placeT < CHARGE.placeSec) return;
    c.placeT = 0;
    c.charges--;
    const q = h.breach.box;
    // On the side where the fighter stands.
    const mx = (q.x0 + q.x1) / 2;
    const mz = (q.z0 + q.z1) / 2;
    const side = (c.x - mx) * h.breach.nx + (c.z - mz) * h.breach.nz >= 0 ? 1 : -1;
    const thick = h.breach.nx ? (q.x1 - q.x0) / 2 : (q.z1 - q.z0) / 2;
    const p: Placed = { id: this.id(), breach: h.breach.id, by: f.id, trigger: c.trigger, t: c.trigger ? -1 : CHARGE.timerSec, x: mx + h.breach.nx * side * (thick + 0.02), y: q.y0 + 1.15, z: mz + h.breach.nz * side * (thick + 0.02) };
    this.placed.push(p);
    this.events.push({ t: 'placed', charge: p.id, breach: p.breach, trigger: p.trigger, x: p.x, y: p.y, z: p.z });
  }
  private detonate(f: Fighter): void {
    for (const p of this.placed) if (p.by === f.id && p.t < 0) p.t = CHARGE.remoteWarningSec;
  }
  private stepCharges(): void {
    for (let i = this.placed.length - 1; i >= 0; i--) {
      const p = this.placed[i]!;
      if (p.t < 0) continue;
      const before = p.t;
      p.t = Math.max(0, p.t - DT);
      // The warning gets faster towards the end.
      const every = p.t > 2 ? 0.5 : p.t > 0.8 ? 0.25 : 0.1;
      if (Math.floor(before / every) !== Math.floor(p.t / every)) this.events.push({ t: 'beep', charge: p.id, x: p.x, y: p.y, z: p.z, last: p.t < 0.8 });
      if (p.t > 0) continue;
      this.placed.splice(i, 1);
      this.openBreach(p.breach);
      this.blast('CHARGE', p.x, p.y, p.z, p.by);
      this.smoke(p.x, p.y - 0.8, p.z, 2.3, 7);
    }
  }
  openBreach(id: number): void {
    const b = this.v.breaches[id]!;
    if (this.coll.gone[b.solid]) return;
    this.coll.gone[b.solid] = 1;
    this.v.nav.refresh(this.coll, b.box);
    this.events.push({ t: 'breach', id, kind: b.kind });
  }

  // ---------------------------------------------------------------- everything that only needs time
  private stepRest(): void {
    for (let i = this.clouds.length - 1; i >= 0; i--) {
      const c = this.clouds[i]!;
      c.t += DT;
      if (c.t >= c.life) this.clouds.splice(i, 1);
    }
    for (let i = this.flares.length - 1; i >= 0; i--) {
      const f = this.flares[i]!;
      f.t += DT;
      f.y -= 1.35 * DT;
      f.x += 0.9 * DT;
      f.z += 0.35 * DT;
      if (f.t >= f.life || f.y < this.v.terrain.at(f.x, f.z) + 0.3) this.flares.splice(i, 1);
    }
    for (const t of this.targets)
      if (t.down > 0) {
        t.back -= DT;
        if (t.back <= 0) t.down = Math.max(0, t.down - DT * 2.5);
      }
    for (const q of this.vehicles) {
      if (stepVehicle(q, DT)) this.events.push({ t: 'vehicle', id: q.id, stage: q.stage, hits: q.engineHits });
      if (q.stage !== STAGE.FIRE || this.tick % 15) continue;
      for (const f of this.fighters) if (f.alive && this.v.fleet.distance(q.id, f.core.x, f.core.y + 0.8, f.core.z) < 1) this.hurt(f, 7, f.id, 'FIRE', false, 0);
    }
    this.soak(DT);
  }
  /** The ground gets wet within a few seconds of rain and dries slowly. */
  soak(sec: number): void {
    const rain = this.weather === 'RAIN' ? 1 : 0;
    this.wet += (rain - this.wet) * (1 - Math.exp(-(rain ? 0.8 : 0.25) * sec));
  }

  /** What lies under the feet, for sounds and dust. */
  ground(x: number, z: number, y: number): GroundKind {
    const h = this.v.half;
    if (y > this.v.terrain.at(x, z) + 0.06) return 'CONCRETE';
    if (Math.abs(x) > h || Math.abs(z) > h) return roadDistance(x, z) < 4 ? 'DIRT' : 'SAND';
    for (const s of this.v.streets) if (x > s.x0 && x < s.x1 && z > s.z0 && z < s.z1) return s.kind === 'asphalt' ? 'ASPHALT' : 'DIRT';
    for (const b of this.v.buildings) if (b.kind === 'open' && x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1) return 'TILE';
    return 'GRAVEL';
  }
}
const BEFORE = gaze();
const AFTER = gaze();
/** Bullets are followed for this long. */
const LIFE_TICKS = 72;

/** Unit vector of a direction. */
export function look(yaw: number, pitch: number): [number, number, number] {
  const c = Math.cos(pitch);
  return [-Math.sin(yaw) * c, Math.sin(pitch), -Math.cos(yaw) * c];
}
/** Point beside the line of sight: to the right, up and forward of the eye. */
function offset(g: Gaze, right: number, up: number, forward: number): [number, number, number] {
  const [sy, cy, sp, cp] = [Math.sin(g.yaw), Math.cos(g.yaw), Math.sin(g.pitch), Math.cos(g.pitch)];
  return [g.x + cy * right + sy * sp * up - sy * cp * forward, g.y + cp * up + sp * forward, g.z - sy * right + cy * sp * up - cy * cp * forward];
}

/** Way from a blast to the nearest point of a body. On level ground this is the distance along the ground. */
const apart = (f: Fighter, x: number, y: number, z: number): number => Math.hypot(f.core.x - x, clamp(y, f.core.y, f.core.y + statureOf(f.core)) - y, f.core.z - z);

const res = { t: Infinity, part: 'CHEST' as keyof typeof HIT, miss: Infinity, along: 0 };
/** Head, trunk and legs of a fighter against a ray. Also says how close it came. */
export function hitBody(f: Fighter, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number): typeof res {
  const c = f.core;
  res.t = Infinity;
  res.miss = Infinity;
  const mx = c.x - ox;
  const my = c.y + 0.9 - oy;
  const mz = c.z - oz;
  const along = clamp(mx * dx + my * dy + mz * dz, 0, max);
  const far = Math.hypot(mx - dx * along, my - dy * along, mz - dz * along);
  if (far > 3) return res;
  const crouch = c.crouch === 1;
  const fx = -Math.sin(f.yaw);
  const fz = -Math.cos(f.yaw);
  // The upper body leans into the weapon.
  const lean = crouch ? 0.16 : 0.08;
  const headY = c.y + eyeOf(c) + 0.07;
  const hx = c.x + fx * lean;
  const hz = c.z + fz * lean;
  const headT = sphere(ox - hx, oy - headY, oz - hz, dx, dy, dz, 0.135);
  if (headT < max) {
    res.t = headT;
    res.part = 'HEAD';
  }
  const hip = c.y + (c.climb ? c.tall * 0.45 : crouch ? 0.42 : 0.94);
  const neck = headY - 0.24;
  const bodyT = capsule(ox, oy, oz, dx, dy, dz, c.x + fx * lean * 0.7, neck, c.z + fz * lean * 0.7, c.x, hip, c.z, 0.215);
  if (bodyT < max && bodyT < res.t) {
    res.t = bodyT;
    res.part = 'CHEST';
  }
  const legT = capsule(ox, oy, oz, dx, dy, dz, c.x, hip, c.z, c.x, c.y + 0.12, c.z, crouch ? 0.24 : 0.17);
  if (legT < max && legT < res.t) {
    res.t = legT;
    res.part = 'LEGS';
  }
  // Closest approach to the head.
  const a = clamp((hx - ox) * dx + (headY - oy) * dy + (hz - oz) * dz, 0, max);
  res.along = a;
  res.miss = Math.hypot(ox + dx * a - hx, oy + dy * a - headY, oz + dz * a - hz);
  return res;
}
function sphere(x: number, y: number, z: number, dx: number, dy: number, dz: number, r: number): number {
  const b = x * dx + y * dy + z * dz;
  const q = b * b - (x * x + y * y + z * z - r * r);
  if (q < 0) return Infinity;
  const t = -b - Math.sqrt(q);
  return t >= 0 ? t : Infinity;
}
/** Ray against an upright or leaning capsule. */
function capsule(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number): number {
  const ux = bx - ax;
  const uy = by - ay;
  const uz = bz - az;
  const wx = ox - ax;
  const wy = oy - ay;
  const wz = oz - az;
  const uu = ux * ux + uy * uy + uz * uz;
  const ud = ux * dx + uy * dy + uz * dz;
  const uw = ux * wx + uy * wy + uz * wz;
  const dw = dx * wx + dy * wy + dz * wz;
  const ww = wx * wx + wy * wy + wz * wz;
  const a = uu - ud * ud;
  const b = uu * dw - uw * ud;
  const q = b * b - a * (uu * (ww - r * r) - uw * uw);
  let best = Infinity;
  if (q >= 0 && a > 1e-9) {
    const t = (-b - Math.sqrt(q)) / a;
    const y = uw + t * ud;
    if (t >= 0 && y > 0 && y < uu) best = t;
  }
  return Math.min(best, sphere(wx, wy, wz, dx, dy, dz, r), sphere(ox - bx, oy - by, oz - bz, dx, dy, dz, r));
}
