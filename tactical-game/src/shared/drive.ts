import type { CollisionWorld } from './collision.ts';
import { DT } from './core.ts';
import type { GroundKind } from './game.ts';
import { clamp, lerp } from './math.ts';
import { FULL_LOCK, steerTo } from './ride.ts';
import type { VehicleKind } from './vehicles.ts';
import { SHAPES } from './vehicles.ts';

// A vehicle as one solid body on four springs. Every tick is cut into short steps: springs and dampers press the tyres on the ground, rubber that is stretched along
// and across pulls the body, and an engine with a converter and six gears turns the wheels. All numbers are plausible values for a pickup of this size, not data of a make.

/** Place of the origin (on the ground between the axles) and attitude as a quaternion. */
export interface Pose {
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
}
export interface Wheel {
  /** Metres that the spring is pressed in against standing still, now and one tick ago. Negative = hangs down. */
  up: number;
  was: number;
  /** Radians per second forward, the angle it has rolled (now and one tick ago), and its turn to the left. */
  spin: number;
  angle: number;
  angleWas: number;
  turn: number;
  /** Newtons on the ground. */
  load: number;
  /** Stretch of the rubber along and across, metres. */
  ex: number;
  ey: number;
  /** Speed at which the tread slides over the ground, 0 while it grips. */
  slide: number;
  /** Share of the brake pressure that the anti-lock system lets through. */
  abs: number;
  ground: GroundKind;
  /** Height of what it stands on. */
  floor: number;
}
export type EngineState = 'OFF' | 'CRANK' | 'RUN';
/** Everything about a vehicle that has been moved or is ready to be. Plain numbers, so that a server could send it. */
export interface Drive {
  id: number;
  kind: VehicleKind;
  /** Now and one tick ago, pictures lie in between. */
  at: Pose;
  was: Pose;
  /** Speed of the centre of gravity and turning speed, both in the axes of the world. */
  vx: number;
  vy: number;
  vz: number;
  wx: number;
  wy: number;
  wz: number;
  /** Front right, front left, rear right, rear left. */
  wheels: [Wheel, Wheel, Wheel, Wheel];
  /** Turn of the steering wheel to the left, now and one tick ago. */
  wheel: number;
  wheelWas: number;
  throttle: number;
  brake: number;
  hand: number;
  engine: EngineState;
  /** Seconds that the starter has been turning. */
  crank: number;
  /** Radians per second. */
  revs: number;
  /** -1 = reverse, 0 = parked, 1 to 6. */
  gear: number;
  /** Seconds left of a change of gear, and since the last one. */
  shift: number;
  since: number;
  /** Seconds that the vehicle still stands before the brake pedal takes it backwards. */
  halt: number;
  /** Throttle that the gearbox goes by: it believes at once that somebody is in a hurry, and forgets it slowly. */
  haste: number;
  /** Seconds until the stability control works again after the handbrake, and its torque at the right and the left front wheel. */
  loose: number;
  hold: [number, number];
  /** Metres driven. */
  trip: number;
  /** Speed that was lost in a collision during the last tick, and where it was. */
  crash: number;
  crashAt: [number, number, number];
  /** Seconds without movement. Vehicles that stand are not worked out. */
  still: number;
  /** Whoever sits at the wheel, 0 = nobody. */
  driver: number;
}
/** What the driver wants: the pedals from full brake or reverse to full throttle, the wheel from right (-1) to left (1), the handbrake. */
export interface Pedals {
  go: number;
  steer: number;
  hand: boolean;
}
export const NO_PEDALS: Pedals = { go: 0, steer: 0, hand: false };
/** The world as a vehicle feels it. */
export interface Ground {
  coll: CollisionWorld;
  kind(x: number, z: number, y: number): GroundKind;
  /** 0 = dry, 1 = wet. */
  wet: number;
  /** Boxes with a number from 0 on belong to vehicles, these are not walls. */
  skip: Int16Array;
}

const STEPS = 8;
const H = DT / STEPS;
const G = 9.81;
const RAD = Math.PI / 180;
/** Turn of the front wheels when the steering wheel is at the end of its way. */
export const WHEEL_LOCK = 33 * RAD;

interface Spec {
  mass: number;
  /** Centre of gravity above the ground and behind the middle between the axles. */
  high: number;
  aft: number;
  /** Moments of inertia about the axes to the right, up and back. */
  inertia: readonly [number, number, number];
  /** Front and rear: spring N/m, damper N s/m pressed in and let out, bar against roll N/m. */
  spring: readonly [number, number];
  press: readonly [number, number];
  let: readonly [number, number];
  bar: readonly [number, number];
  /** Way of the springs up to the rubber stops. */
  travel: number;
  /** Rolling radius and inertia of a wheel. */
  radius: number;
  roll: number;
  /** Greatest torque of the brakes at a front wheel, a rear wheel, and of the handbrake. */
  brakes: readonly [number, number, number];
  gears: readonly number[];
  back: number;
  final: number;
  /** Share of the torque that goes to the front axle. */
  split: number;
  /** Air: newtons at 1 m/s. */
  drag: number;
}
const SPEC: Record<VehicleKind, Spec> = {
  PICKUP: {
    mass: 2150, high: 0.66, aft: -0.18, inertia: [4700, 5200, 980], spring: [38500, 47000], press: [2900, 3200], let: [4700, 4900], bar: [17000, 4500], travel: 0.105, radius: 0.386, roll: 1.9,
    brakes: [2950, 1650, 2700], gears: [3.6, 2.1, 1.5, 1, 0.72, 0.6], back: 3.7, final: 3.9, split: 0.36, drag: 0.7,
  },
};
/** Engine: full torque over the speed in 1000 r/min, idle, end of the governor, inertia of everything that turns with it. */
const TORQUE: readonly (readonly [number, number])[] = [[0, 0], [0.5, 120], [0.8, 215], [1.2, 320], [1.6, 420], [2.4, 430], [3, 405], [3.4, 375], [3.9, 320], [4.4, 230], [4.7, 0]];
const RPM = Math.PI / 30;
export const IDLE = 800 * RPM;
const TOP = 4500 * RPM;
const FLYWHEEL = 0.32;
/** The converter: torque at rest is this times the square of the engine speed, and grows by this much at most. */
const CONVERTER = { k: 0.0088, gain: 0.85 } as const;
/** Seconds that the starter turns, that a change of gear takes, and that a gear is kept at least. */
export const CRANK_SEC = 0.8;
const SHIFT = { sec: 0.24, lever: 0.3, keep: 0.75 } as const;
/** Someone who brakes wants to stand first. Only a foot that stays on the pedal for this long goes on backwards, seconds. */
const HALT = 0.6;
/** Speed that a crash has to take away in one tick to stall the engine. */
export const STALL_M_S = 7.5;

/** What tyres find: grip dry and wet, the share that is left when they slide, slip at which it is greatest along and across, resistance to rolling. Plausible values. */
const TYRE: Record<GroundKind, { dry: number; wet: number; slide: number; along: number; across: number; roll: number }> = {
  ASPHALT: { dry: 1, wet: 0.7, slide: 0.8, along: 0.1, across: 0.14, roll: 0.013 },
  CONCRETE: { dry: 0.9, wet: 0.64, slide: 0.8, along: 0.1, across: 0.14, roll: 0.013 },
  TILE: { dry: 0.75, wet: 0.5, slide: 0.76, along: 0.1, across: 0.14, roll: 0.013 },
  DIRT: { dry: 0.72, wet: 0.52, slide: 0.88, along: 0.16, across: 0.21, roll: 0.026 },
  GRAVEL: { dry: 0.66, wet: 0.58, slide: 0.9, along: 0.19, across: 0.24, roll: 0.032 },
  SAND: { dry: 0.58, wet: 0.62, slide: 0.97, along: 0.26, across: 0.32, roll: 0.075 },
};
/** Way that a tyre rolls until its rubber is stretched, along and across. */
const RELAX = [0.2, 0.4] as const;
/** Friction inside of the rubber, N s/m. */
const RUBBER = 1700;
/** Rubber holds a little less across than along. The rear tyres get by with less slip than the front ones, that keeps the vehicle on its way. */
const ACROSS = 0.88;
const STIFF = [1.08, 0.72] as const;
/** What twisted treads do against turning, N m for each rad/s. */
const CALM = 2600;
/** Stability control: faster turning than the wheel asks for, rad/s, from which it brakes the outer front wheel, and torque for each rad/s more. Off while the handbrake is pulled and for a moment after. */
const STABLE = { from: 0.12, torque: 5200, most: 2600, wait: 0.35 } as const;

/** Highest step that a wheel rolls up, metres. */
const CLIMB = 0.26;

/** Outline from above with cut corners, in the axes of the vehicle. */
const OUTLINE: Record<VehicleKind, readonly (readonly [number, number])[]> = {
  PICKUP: [[0.72, -2.49], [0.95, -2.02], [0.95, 2.74], [0.86, 2.9], [-0.86, 2.9], [-0.95, 2.74], [-0.95, -2.02], [-0.72, -2.49]],
};
/** Height of the body above the wheels. Everything that is higher than a step holds it up. */
const HIGH = 1.8;
/** Points that the body can rest on when the wheels do not reach the ground: bumpers, sills, corners of the roof. */
const BELLY: readonly (readonly [number, number, number])[] = [
  [0.72, 0.3, -2.45], [-0.72, 0.3, -2.45], [0.8, 0.44, 2.85], [-0.8, 0.44, 2.85], [0.88, 0.36, 0], [-0.88, 0.36, 0], [0.62, 1.8, -0.5], [-0.62, 1.8, -0.5], [0.62, 1.8, 1], [-0.62, 1.8, 1],
];

const pose = (): Pose => ({ x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 });
const wheel = (): Wheel => ({ up: 0, was: 0, spin: 0, angle: 0, angleWas: 0, turn: 0, load: 0, ex: 0, ey: 0, slide: 0, abs: 1, ground: 'SAND', floor: -1e9 });

/** Attitude of a vehicle that stands on its four wheels. height: ground below a point. */
export function stand(kind: VehicleKind, x: number, z: number, yaw: number, height: (x: number, z: number) => number, out = pose()): Pose {
  const w = SHAPES[kind].wheel;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const at = (a: number, b: number): number => height(x + a * c + b * s, z - a * s + b * c);
  const [fr, fl, rr, rl] = [at(w.x, w.front), at(-w.x, w.front), at(w.x, w.rear), at(-w.x, w.rear)] as const;
  // Up is square to both slopes: across the axles and along the wheelbase.
  let ux = (fl + rl - fr - rr) / (4 * w.x);
  let uz = (fr + fl - rr - rl) / (2 * (w.rear - w.front));
  let uy = 1 / Math.sqrt(ux * ux + uz * uz + 1);
  ux *= uy;
  uz *= uy;
  // Shortest turn from upright to that, then the turn to the left.
  uy = Math.sqrt((1 + uy) / 2);
  const [px, pz] = [uz / (2 * uy), -ux / (2 * uy)];
  const [cy, sy] = [Math.cos(yaw / 2), Math.sin(yaw / 2)];
  return Object.assign(out, { x, y: (fr + fl + rr + rl) / 4, z, qx: cy * px + sy * pz, qy: sy * uy, qz: cy * pz - sy * px, qw: cy * uy });
}

/** steer: turn that the steering wheel was left in, radians to the left. */
export function makeDrive(id: number, kind: VehicleKind, at: Pose, steer = 0): Drive {
  const d: Drive = {
    id, kind, at: { ...at }, was: { ...at }, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, wheels: [wheel(), wheel(), wheel(), wheel()], wheel: steer, wheelWas: steer, throttle: 0, brake: 0, hand: 1,
    engine: 'OFF', crank: 0, revs: 0, gear: 0, shift: 0, since: 9, halt: 0, haste: 0, loose: 0, hold: [0, 0], trip: 0, crash: 0, crashAt: [0, 0, 0], still: 0, driver: 0,
  };
  turnFront(d);
  return d;
}
/** Place and attitude between the last tick and this one. k: 0-1. */
export function poseAt(d: Drive, k: number, out = pose()): Pose {
  const { was: a, at: b } = d;
  const s = a.qx * b.qx + a.qy * b.qy + a.qz * b.qz + a.qw * b.qw < 0 ? -k : k;
  const x = a.qx * (1 - k) + b.qx * s;
  const y = a.qy * (1 - k) + b.qy * s;
  const z = a.qz * (1 - k) + b.qz * s;
  const w = a.qw * (1 - k) + b.qw * s;
  const l = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
  return Object.assign(out, { x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), z: lerp(a.z, b.z, k), qx: x * l, qy: y * l, qz: z * l, qw: w * l });
}
/** Points the front wheels where the steering wheel stands, the inner one a little more. Returns the tangent of their turn over the wheelbase. */
function turnFront(d: Drive): number {
  const { wheel: w } = SHAPES[d.kind];
  const base = w.rear - w.front;
  const k = Math.tan((d.wheel / FULL_LOCK) * WHEEL_LOCK) / base;
  d.wheels[0].turn = Math.atan((base * k) / (1 + w.x * k));
  d.wheels[1].turn = Math.atan((base * k) / (1 - w.x * k));
  return k;
}
/** Head lamps burn exactly as long as the engine runs. */
export const lampsOn = (d: Drive): boolean => d.engine === 'RUN';
/** Turn of the vehicle to the left. */
export const yawOf = (p: Pose): number => Math.atan2(2 * (p.qw * p.qy + p.qx * p.qz), 1 - 2 * (p.qx * p.qx + p.qy * p.qy));
/** Speed forward in m/s, negative when it rolls back. */
export function speedOf(d: Drive): number {
  const q = d.at;
  return -(d.vx * 2 * (q.qx * q.qz + q.qw * q.qy) + d.vy * 2 * (q.qy * q.qz - q.qw * q.qx) + d.vz * (1 - 2 * (q.qx * q.qx + q.qy * q.qy)));
}
/** Farthest that the driver turns the wheel at a speed, 0-1: a little more than the tyres can use, all of it only when slow. */
export function lockAt(v: number): number {
  const w = SHAPES.PICKUP.wheel;
  return Math.min(1, (Math.atan(((w.rear - w.front) * 8.2) / Math.max(v * v, 1)) + 5 * RAD) / WHEEL_LOCK);
}

/** Rows of the attitude: columns are the axes to the right, up and back. */
const R = new Float64Array(9);
function rows(p: Pose): void {
  const { qx: x, qy: y, qz: z, qw: w } = p;
  R[0] = 1 - 2 * (y * y + z * z);
  R[1] = 2 * (x * y - w * z);
  R[2] = 2 * (x * z + w * y);
  R[3] = 2 * (x * y + w * z);
  R[4] = 1 - 2 * (x * x + z * z);
  R[5] = 2 * (y * z - w * x);
  R[6] = 2 * (x * z - w * y);
  R[7] = 2 * (y * z + w * x);
  R[8] = 1 - 2 * (x * x + y * y);
}
/** Centre of gravity, forces and torques of the present step. */
const P = new Float64Array(3);
const F = new Float64Array(3);
const T = new Float64Array(3);
/** Adds a force at a point given from the centre of gravity. */
function push(x: number, y: number, z: number, fx: number, fy: number, fz: number): void {
  F[0]! += fx;
  F[1]! += fy;
  F[2]! += fz;
  T[0]! += y * fz - z * fy;
  T[1]! += z * fx - x * fz;
  T[2]! += x * fy - y * fx;
}
const W3 = new Float64Array(3);
/** Turning speed that a torque gives in one second. */
function spinBy(s: Spec, x: number, y: number, z: number): Float64Array {
  const a = (R[0]! * x + R[3]! * y + R[6]! * z) / s.inertia[0];
  const b = (R[1]! * x + R[4]! * y + R[7]! * z) / s.inertia[1];
  const c = (R[2]! * x + R[5]! * y + R[8]! * z) / s.inertia[2];
  W3[0] = R[0]! * a + R[1]! * b + R[2]! * c;
  W3[1] = R[3]! * a + R[4]! * b + R[5]! * c;
  W3[2] = R[6]! * a + R[7]! * b + R[8]! * c;
  return W3;
}

/** Torque of the engine at full throttle. */
export function torqueAt(revs: number): number {
  const n = revs / RPM / 1000;
  for (let i = 1; i < TORQUE.length; i++) {
    const [a, b] = [TORQUE[i - 1]!, TORQUE[i]!];
    if (n <= b[0]) return lerp(a[1], b[1], (n - a[0]) / (b[0] - a[0]));
  }
  return 0;
}

/** A vehicle that moves during this tick. */
export interface Moving {
  d: Drive;
  pedals: Pedals;
  /** 0-1, what a damaged engine still gives. */
  power: number;
  /** Vehicles close by, also those that stand. */
  others: readonly Drive[];
  /** Solids that it could touch during the tick, found by the step itself. */
  near: number[];
}
/** Solids near the vehicle that is worked out right now. */
let near: number[] = [];

/** Moves vehicles by one tick, all of them by one short step after the other, so that two that touch push each other evenly. wake: called for one that is pushed. */
export function stepDrives(list: readonly Moving[], g: Ground, wake: (d: Drive) => void): void {
  for (const m of list) begin(m, g);
  for (let n = 0; n < STEPS; n++) {
    // First all forces, then everything that touches, and only then does anything move.
    for (const m of list) forces(m, g);
    for (const { d, near: solids, others } of list) {
      near = solids;
      centre(d);
      collide(d, SPEC[d.kind], g, others, wake);
    }
    for (const m of list) advance(m.d);
  }
  for (const { d } of list) {
    if (d.crash > STALL_M_S && d.engine !== 'OFF') stop(d);
    d.trip += Math.abs(speedOf(d)) * DT;
    const quiet = d.engine === 'OFF' && Math.abs(d.vx) + Math.abs(d.vy) + Math.abs(d.vz) < 0.02 && Math.abs(d.wx) + Math.abs(d.wy) + Math.abs(d.wz) < 0.01;
    d.still = quiet ? d.still + DT : 0;
  }
}

/** What stays the same during a tick. */
function begin(m: Moving, g: Ground): void {
  const { d } = m;
  const s = SPEC[d.kind];
  const p = d.at;
  Object.assign(d.was, p);
  d.wheelWas = d.wheel;
  for (const w of d.wheels) {
    w.was = w.up;
    w.angleWas = w.angle;
  }
  d.crash = 0;
  rows(p);
  controls(d, m.pedals, s);
  gearbox(d, s);

  // Everything that stands around, looked up once.
  const reach = 3.4 + Math.hypot(d.vx, d.vz) * DT;
  g.coll.inside(p.x - reach, p.z - reach, p.x + reach, p.z + reach, m.near);
  for (let k = m.near.length - 1; k >= 0; k--) if (g.skip[m.near[k]!]! >= 0) m.near.splice(k, 1);
  const { wheel: at } = SHAPES[d.kind];
  for (const [k, w] of d.wheels.entries()) {
    const x = k & 1 ? -at.x : at.x;
    const z = k < 2 ? at.front : at.rear;
    w.ground = g.kind(p.x + R[0]! * x + R[2]! * z, p.z + R[6]! * x + R[8]! * z, p.y);
  }
}

/** Attitude and centre of gravity of the vehicle that is worked out next. */
function centre({ at: p, kind }: Drive): void {
  const { high, aft } = SPEC[kind];
  rows(p);
  P[0] = p.x + R[1]! * high + R[2]! * aft;
  P[1] = p.y + R[4]! * high + R[5]! * aft;
  P[2] = p.z + R[7]! * high + R[8]! * aft;
}
/** What gravity, springs, tyres and air do to the speed of a vehicle during a short step. */
function forces(m: Moving, g: Ground): void {
  const { d } = m;
  const s = SPEC[d.kind];
  near = m.near;
  centre(d);
  F[0] = F[2] = T[0] = T[1] = T[2] = 0;
  F[1] = -s.mass * G;
  tyres(d, s, g, m.power);
  const v = Math.sqrt(d.vx * d.vx + d.vz * d.vz);
  F[0]! -= s.drag * v * d.vx;
  F[2]! -= s.drag * v * d.vz;
  T[1]! -= CALM * d.wy;
  belly(d, g);
  // The body never turns over. A real one can.
  const lean = 0.8 - R[4]!;
  if (lean > 0) {
    T[0]! -= R[7]! * lean * 160000 + d.wx * 9000;
    T[2]! += R[1]! * lean * 160000 - d.wz * 9000;
  }
  d.vx += (F[0]! / s.mass) * H;
  d.vy += (F[1]! / s.mass) * H;
  d.vz += (F[2]! / s.mass) * H;
  const w = spinBy(s, T[0]!, T[1]!, T[2]!);
  d.wx = (d.wx + w[0]! * H) * 0.9995;
  d.wy = (d.wy + w[1]! * H) * 0.9995;
  d.wz = (d.wz + w[2]! * H) * 0.9995;
}
/** Moves on by one short step. */
function advance(d: Drive): void {
  const s = SPEC[d.kind];
  const p = d.at;
  centre(d);
  P[0]! += d.vx * H;
  P[1]! += d.vy * H;
  P[2]! += d.vz * H;
  turn(p, d.wx * H, d.wy * H, d.wz * H);
  rows(p);
  p.x = P[0]! - R[1]! * s.high - R[2]! * s.aft;
  p.y = P[1]! - R[4]! * s.high - R[5]! * s.aft;
  p.z = P[2]! - R[7]! * s.high - R[8]! * s.aft;
}

/** Turns the attitude by a small angle about the axes of the world. */
function turn(p: Pose, x: number, y: number, z: number): void {
  const { qx, qy, qz, qw } = p;
  const a = qx + 0.5 * (x * qw + y * qz - z * qy);
  const b = qy + 0.5 * (y * qw + z * qx - x * qz);
  const c = qz + 0.5 * (z * qw + x * qy - y * qx);
  const w = qw - 0.5 * (x * qx + y * qy + z * qz);
  const l = 1 / Math.sqrt(a * a + b * b + c * c + w * w);
  p.qx = a * l;
  p.qy = b * l;
  p.qz = c * l;
  p.qw = w * l;
}

/** The engine goes out: nothing burns, turns or shines any more. */
export function stop(d: Drive): void {
  d.engine = 'OFF';
  d.crank = 0;
  d.throttle = 0;
}
/** The starter begins to turn. */
export function start(d: Drive): void {
  if (d.engine !== 'OFF') return;
  d.engine = 'CRANK';
  d.crank = 0;
  d.still = 0;
}

/** Feet and hands of the driver. */
function controls(d: Drive, i: Pedals, s: Spec): void {
  const v = speedOf(d);
  const go = clamp(i.go, -1, 1);
  const here = d.driver !== 0;
  if (d.engine === 'CRANK') {
    d.crank += DT;
    d.revs += (230 * RPM - d.revs) * 0.3;
    if (d.crank >= CRANK_SEC - 1e-9) {
      d.engine = 'RUN';
      d.revs = 1050 * RPM;
    }
  } else if (d.engine === 'OFF') d.revs = Math.max(0, d.revs - 260 * RPM * DT * 8);
  // Forward and back share one pedal pair: against the direction of travel it is the brake, from standing it changes the gear.
  const run = d.engine === 'RUN';
  if (run && here) {
    if (go >= -0.05) d.halt = 0;
    else if (v > 0.9) d.halt = HALT;
    else if (v < 0.3) d.halt = Math.max(0, d.halt - DT);
    if (go > 0.05 && v > -0.9 && d.gear < 1) gearTo(d, 1, SHIFT.lever);
    else if (go < -0.05 && v < 0.9 && d.gear > -1 && d.halt <= 0) gearTo(d, -1, SHIFT.lever);
  } else if (!here && Math.abs(v) < 0.5) d.gear = 0;
  const along = go * (d.gear < 0 ? -1 : 1);
  const gas = run && d.gear !== 0 && d.shift <= 0 ? Math.max(0, along) : 0;
  let stopIt = Math.max(0, -along);
  // A driver without a foot on the throttle keeps a vehicle that has stopped where it is.
  if (Math.abs(v) < 1.3 && Math.abs(go) < 0.05) stopIt = 0.55;
  if (!run) stopIt = 0.8;
  d.throttle += clamp(gas - d.throttle, -9 * DT, 4.5 * DT);
  d.brake += clamp(stopIt - d.brake, -12 * DT, 7 * DT);
  d.hand = !here || i.hand ? 1 : 0;

  // The wheel turns as fast as hands turn it. Tyres that are dragged sideways pull it towards the way the vehicle really goes.
  const steer = here ? clamp(i.steer, -1, 1) : 0;
  const forward = Math.max(v, 0);
  const side = R[0]! * d.vx + R[3]! * d.vy + R[6]! * d.vz + d.wy * (SHAPES[d.kind].wheel.front - s.aft);
  const drift = forward > 3 ? Math.atan2(-side, forward) : 0;
  const self = clamp(drift - (d.wheel / FULL_LOCK) * WHEEL_LOCK * 0.35, -0.5, 0.5) * 0.6 * clamp((forward - 3) / 5, 0, 1);
  const want = clamp(steer * lockAt(forward) + (Math.abs(drift) > 0.05 || !steer ? self / WHEEL_LOCK : 0), -1, 1);
  // Without the engine it stays as it was left.
  if (here && (run || steer)) d.wheel = steerTo(d.wheel, want, DT, FULL_LOCK);
  const k = turnFront(d);
  // Turning speed that belongs to the way the wheels point, as far as the ground allows it.
  d.loose = i.hand && here ? STABLE.wait : Math.max(0, d.loose - DT);
  const most = 8.5 / Math.max(forward, 1);
  const over = d.wy - clamp(forward * k, -most, most);
  const help = here && forward > 4 && d.loose <= 0 ? clamp((Math.abs(over) - STABLE.from) * STABLE.torque, 0, STABLE.most) : 0;
  d.hold[0] = over > 0 ? help : 0;
  d.hold[1] = over < 0 ? help : 0;
}

function gearTo(d: Drive, gear: number, sec: number): void {
  d.gear = gear;
  d.shift = sec;
  d.since = 0;
}
/** The automatic gearbox: later and higher the more throttle there is. */
function gearbox(d: Drive, s: Spec): void {
  d.shift = Math.max(0, d.shift - DT);
  d.since += DT;
  d.haste += (d.throttle - d.haste) * (d.throttle > d.haste ? 9 : 0.45) * DT;
  if (d.gear < 1 || d.shift > 0 || d.since < SHIFT.keep || d.engine !== 'RUN') return;
  const out = shaft(d, s) * s.final;
  const n = (out * s.gears[d.gear - 1]!) / RPM;
  const t = d.haste;
  if (d.gear < s.gears.length && n > lerp(1850, 3950, t * t)) gearTo(d, d.gear + 1, SHIFT.sec);
  else if (d.gear > 1) {
    const down = (out * s.gears[d.gear - 2]!) / RPM;
    if (n < lerp(1000, 2050, t) && down < 3700) gearTo(d, d.gear - 1, SHIFT.sec);
  }
}
/** Speed of the shaft behind the gearbox before the axles, radians per second. */
const shaft = (d: Drive, s: Spec): number => ((d.wheels[0].spin + d.wheels[1].spin) * s.split + (d.wheels[2].spin + d.wheels[3].spin) * (1 - s.split)) / 2;

/** Engine, converter and gears of one step. Returns the torque on the shaft and how strongly it answers to the speed of the shaft. */
const drive = { torque: 0, stiff: 0 };
function engine(d: Drive, s: Spec, power: number): void {
  drive.torque = drive.stiff = 0;
  if (d.engine !== 'RUN') return;
  const ratio = (d.gear < 0 ? -s.back : d.gear ? s.gears[d.gear - 1]! : 0) * s.final;
  const n = d.revs / RPM;
  // Idle is held by itself, the governor closes at the top.
  const gas = Math.max(d.throttle, clamp(0.17 + (800 - n) * 0.0045, 0, 1)) * clamp((TOP - d.revs) / (120 * RPM), 0, 1);
  let load = 0;
  if (ratio && d.shift < SHIFT.lever * 0.6) {
    const turbine = Math.max(0, shaft(d, s) * ratio);
    const top = Math.max(d.revs, turbine, 60);
    // From second gear on the lock-up closes and there is hardly any slip left.
    const width = d.gear > 1 && turbine > 1150 * RPM ? 0.06 : 0.34;
    const slip = clamp((d.revs - turbine) / (width * top), -1, 1);
    load = CONVERTER.k * top * top * slip * (slip < 0 ? 0.7 : 1);
    const gain = slip > 0 ? 1 + CONVERTER.gain * clamp(1 - turbine / (0.87 * d.revs + 1e-6), 0, 1) : 1;
    const cut = d.shift > 0 ? 0.35 : 1;
    drive.torque = load * gain * ratio * 0.93 * cut;
    drive.stiff = Math.abs(slip) < 1 ? ((CONVERTER.k * top) / width) * ratio * ratio : 0;
  }
  // The first gears do not get everything, otherwise the wheels would only spin.
  const full = torqueAt(d.revs) * power * (Math.abs(d.gear) === 1 ? 0.86 : 1);
  const own = gas * full - (1 - gas) * (26 + n * 0.018);
  d.revs = Math.max(200 * RPM, d.revs + ((own - load) / FLYWHEEL) * H);
}

/** Height and slope of the ground below a wheel, as a ball of its radius would feel it. */
const foot = { y: 0, nx: 0, ny: 1, nz: 0 };
function under(g: Ground, x: number, z: number, low: number, w: Wheel, r: number, fx: number, fz: number): void {
  const t = g.coll.terrain!;
  const n = t.normal(x, z);
  foot.y = t.at(x, z);
  foot.nx = n[0];
  foot.ny = n[1];
  foot.nz = n[2];
  const b = g.coll.data;
  const high = Math.max(low, foot.y, w.load > 0 ? w.floor : low) + CLIMB;
  // Kerbs, steps and slabs: only as high as a wheel climbs.
  for (const k of near) {
    const o = k * 6;
    const top = b[o + 4]!;
    if (top > high || top <= foot.y) continue;
    const dx = x - clamp(x, b[o]!, b[o + 3]!);
    const dz = z - clamp(z, b[o + 2]!, b[o + 5]!);
    const a = dx * fx + dz * fz;
    const c = Math.max(0, Math.abs(dx * fz - dz * fx) - 0.12) * 5;
    const e2 = a * a + c * c;
    if (e2 >= r * r * 0.98) continue;
    const up = Math.sqrt(r * r - e2);
    if (top + up - r <= foot.y) continue;
    foot.y = top + up - r;
    foot.nx = (a * fx) / r;
    foot.nz = (a * fz) / r;
    foot.ny = Math.sqrt(1 - (a / r) * (a / r));
  }
  w.floor = foot.y;
}

/** Springs, rubber, brakes and drive of one step. */
function tyres(d: Drive, s: Spec, g: Ground, power: number): void {
  const { wheel: at } = SHAPES[d.kind];
  engine(d, s, power);
  const [fr, fl, rr, rl] = d.wheels;
  // Differentials that hold back a wheel which runs away.
  const lock = [clamp((fl.spin - fr.spin) * 8, -120, 120), clamp((rl.spin - rr.spin) * 60, -420, 420)];
  const mid = clamp((rr.spin + rl.spin - fr.spin - fl.spin) * 30, -520, 520);
  const [Xx, Xy, Xz, Yx, Yy, Yz, Zx, Zy, Zz] = [R[0]!, R[3]!, R[6]!, R[1]!, R[4]!, R[7]!, R[2]!, R[5]!, R[8]!];
  for (let k = 0; k < 4; k++) {
    const w = d.wheels[k as 0 | 1 | 2 | 3];
    const front = k < 2;
    const a = front ? 0 : 1;
    const bx = k & 1 ? -at.x : at.x;
    const bz = (front ? at.front : at.rear) - s.aft;
    // From the centre of gravity to where the tyre touches level ground.
    let x = Xx * bx - Yx * s.high + Zx * bz;
    let y = Xy * bx - Yy * s.high + Zy * bz;
    let z = Xz * bx - Yz * s.high + Zz * bz;
    const hx = -Math.sin(w.turn);
    const hz = -Math.cos(w.turn);
    let fx = Xx * hx + Zx * hz;
    let fy = Xy * hx + Zy * hz;
    let fz = Xz * hx + Zz * hz;
    under(g, P[0]! + x, P[2]! + z, P[1]! + y, w, s.radius, fx, fz);
    const { nx, ny, nz } = foot;
    const lean = Math.max(0.45, nx * Yx + ny * Yy + nz * Yz);
    const up = Math.max(-0.2, (foot.y - P[1]! - y) / Math.max(0.5, Yy));
    const still = (s.mass * G * (front ? at.rear - s.aft : s.aft - at.front)) / (2 * (at.rear - at.front));
    const free = -still / s.spring[a]!;
    w.up = Math.max(up, free);
    const cx = d.vx + d.wy * z - d.wz * y;
    const cy = d.vy + d.wz * x - d.wx * z;
    const cz = d.vz + d.wx * y - d.wy * x;
    const rate = clamp(-(cx * nx + cy * ny + cz * nz) / lean, -3, 3);
    let load = 0;
    if (up > free) {
      load = still + s.spring[a]! * up + (rate > 0 ? s.press : s.let)[a]! * rate;
      // Rubber stops at the end of the way swallow most of the push.
      if (up > s.travel) load += 330000 * (up - s.travel) * (rate > 0 ? 1 : 0.25);
    }
    // The bar joins the two springs of an axle.
    const twin = d.wheels[(k ^ 1) as 0 | 1 | 2 | 3];
    load = up > free ? Math.max(0, load + s.bar[a]! * (w.up - twin.up)) / lean : 0;
    w.load = load;
    // Where it really touches.
    x += Yx * w.up;
    y += Yy * w.up;
    z += Yz * w.up;
    push(x, y, z, nx * load, ny * load, nz * load);
    const dot = fx * nx + fy * ny + fz * nz;
    fx -= nx * dot;
    fy -= ny * dot;
    fz -= nz * dot;
    const l = 1 / Math.sqrt(fx * fx + fy * fy + fz * fz);
    fx *= l;
    fy *= l;
    fz *= l;
    // To the right of the wheel.
    const sx = fy * nz - fz * ny;
    const sy = fz * nx - fx * nz;
    const sz = fx * ny - fy * nx;
    const vl = cx * fx + cy * fy + cz * fz;
    const vs = cx * sx + cy * sy + cz * sz;

    const t = TYRE[w.ground];
    const usual = (s.mass * G) / 4;
    const mu = lerp(t.dry, t.wet, g.wet) * clamp(1 - 0.1 * (load / usual - 1), 0.75, 1.08);
    const ux = vl - w.spin * s.radius;
    const roll = Math.abs(w.spin) * s.radius;
    w.ex = (w.ex + ux * H) / (1 + (roll / RELAX[0]) * H);
    w.ey = (w.ey + vs * H) / (1 + (roll / RELAX[1]) * H);
    const mx = RELAX[0] * t.along;
    const my = RELAX[1] * t.across * STIFF[a]!;
    let ka = w.ex / mx;
    let kc = w.ey / my;
    let rho = Math.sqrt(ka * ka + kc * kc);
    const slides = rho > 1;
    if (slides) {
      ka /= rho;
      kc /= rho;
      w.ex /= rho;
      w.ey /= rho;
      rho = 1;
    }
    const speed = Math.sqrt(ux * ux + vs * vs);
    w.slide = slides && load > 0 ? speed : 0;
    const most = mu * load * (slides ? lerp(t.slide, 1, Math.exp(-speed / 5)) : 1);
    let pull = -most * (2 - rho) * ka;
    let side = -most * ACROSS * (2 - rho) * kc;
    const damp = load > 0 && !slides ? RUBBER : 0;
    pull -= damp * ux;
    side -= damp * vs;
    const sum = Math.sqrt(pull * pull + side * side);
    if (sum > most && sum > 0) {
      pull *= most / sum;
      side *= most / sum;
    }
    push(x, y, z, fx * pull + sx * side, fy * pull + sy * side, fz * pull + sz * side);

    // The wheel itself. Its answer to the ground and to the gears is worked out for the end of the step, because it is so much lighter than the vehicle.
    const share = (front ? s.split : 1 - s.split) / 2;
    const torque = drive.torque * share + (k & 1 ? -1 : 1) * lock[a]! + (front ? 0.5 : -0.5) * mid;
    const grip = slides || load <= 0 ? 0 : ((2 * most) / mx) * (1 - rho) * H + damp;
    const under_ = s.roll + H * (grip * s.radius * s.radius + drive.stiff * share * share);
    let spin = w.spin + (H * (torque - pull * s.radius)) / under_;
    // Brakes and the resistance of the ground only ever stop a wheel.
    const slip = vl > 2 ? (vl - spin * s.radius) / vl : 0;
    w.abs = clamp(w.abs + (slip > t.along * 1.12 ? -15 : 8) * H, 0.12, 1);
    const hold = d.brake * s.brakes[a]! * w.abs + (front ? d.hold[k as 0 | 1]! * w.abs : d.hand * s.brakes[2]) + t.roll * load * s.radius + (d.gear === 0 && !front ? 2200 : 0);
    const less = (H * hold) / under_;
    spin = Math.abs(spin) <= less ? 0 : spin - Math.sign(spin) * less;
    w.spin = clamp(spin, -260, 260);
    w.angle += w.spin * H;
  }
}

/** Bumpers, sills and roof on the ground. */
function belly(d: Drive, g: Ground): void {
  const t = g.coll.terrain!;
  const s = SPEC[d.kind];
  for (const [bx, by, bz] of BELLY) {
    const [a, b, c] = [bx, by - s.high, bz - s.aft];
    const x = R[0]! * a + R[1]! * b + R[2]! * c;
    const y = R[3]! * a + R[4]! * b + R[5]! * c;
    const z = R[6]! * a + R[7]! * b + R[8]! * c;
    const deep = t.at(P[0]! + x, P[2]! + z) - P[1]! - y;
    if (deep <= 0) continue;
    const [nx, ny, nz] = t.normal(P[0]! + x, P[2]! + z);
    const cx = d.vx + d.wy * z - d.wz * y;
    const cy = d.vy + d.wz * x - d.wx * z;
    const cz = d.vz + d.wx * y - d.wy * x;
    const into = cx * nx + cy * ny + cz * nz;
    const f = Math.max(0, 140000 * Math.min(deep, 0.4) - 9000 * into);
    const [tx, ty, tz] = [cx - nx * into, cy - ny * into, cz - nz * into];
    const rub = (0.45 * f) / (Math.sqrt(tx * tx + ty * ty + tz * tz) + 0.3);
    push(x, y, z, nx * f - tx * rub, ny * f - ty * rub, nz * f - tz * rub);
  }
}

// ---------------------------------------------------------------- collisions
/** Corners of the outline in the world, x and z in turn. */
const C = new Float64Array(16);
const Q = new Float64Array(16);
const hit = { nx: 0, nz: 0, deep: 0, n: 0, x: [0, 0], z: [0, 0] };
/** Overlap of the outline C with a box that is turned to the left. The direction leads out of the box. inner: says whether a face of the box is hidden by its neighbour. */
function overlap(bx: number, bz: number, c: number, s: number, hx: number, hz: number, inner: ((x: number, z: number) => boolean) | null): boolean {
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  for (let k = 0; k < 8; k++) {
    const wx = C[k * 2]! - bx;
    const wz = C[k * 2 + 1]! - bz;
    const x = c * wx - s * wz;
    const z = s * wx + c * wz;
    Q[k * 2] = x;
    Q[k * 2 + 1] = z;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (z < z0) z0 = z;
    if (z > z1) z1 = z;
  }
  if (x0 >= hx || x1 <= -hx || z0 >= hz || z1 <= -hz) return false;
  // The part of the outline that lies inside of the box.
  let list: [number, number][] = [];
  for (let k = 0; k < 8; k++) list.push([Q[k * 2]!, Q[k * 2 + 1]!]);
  for (const [axis, sign, lim] of [[0, 1, hx], [0, -1, hx], [1, 1, hz], [1, -1, hz]] as const) {
    const cut: [number, number][] = [];
    list.forEach((a, k) => {
      const b = list[(k + 1) % list.length]!;
      const da = lim - a[axis] * sign;
      const db = lim - b[axis] * sign;
      if (da >= 0) cut.push(a);
      if (da * db < 0) cut.push([a[0] + ((b[0] - a[0]) * da) / (da - db), a[1] + ((b[1] - a[1]) * da) / (da - db)]);
    });
    list = cut;
    if (list.length < 2) return false;
  }
  let [mx, mz] = [0, 0];
  for (const q of list) {
    mx += q[0] / list.length;
    mz += q[1] / list.length;
  }
  let best = Infinity;
  let nx = 0;
  let nz = 0;
  const faces = [[1, 0, hx - x0], [-1, 0, x1 + hx], [0, 1, hz - z0], [0, -1, z1 + hz]] as const;
  for (const [ax, az, deep] of faces) {
    if (deep >= best) continue;
    if (inner) {
      const px = ax ? ax * (hx + 0.03) : mx;
      const pz = az ? az * (hz + 0.03) : mz;
      if (inner(bx + c * px + s * pz, bz - s * px + c * pz)) continue;
    }
    [best, nx, nz] = [deep, ax, az];
  }
  for (let k = 0; k < 8; k++) {
    const j = ((k + 1) % 8) * 2;
    // Outwards from the vehicle.
    let ex = Q[j + 1]! - Q[k * 2 + 1]!;
    let ez = Q[k * 2]! - Q[j]!;
    const l = Math.hypot(ex, ez);
    ex /= l;
    ez /= l;
    const deep = ex * Q[k * 2]! + ez * Q[k * 2 + 1]! + Math.abs(ex) * hx + Math.abs(ez) * hz;
    if (deep <= 0) return false;
    if (deep * 1.03 + 0.004 < best) [best, nx, nz] = [deep, -ex, -ez];
  }
  if (best === Infinity) return false;
  // Both ends of the edge that touches.
  let lo = Infinity;
  let hi = -Infinity;
  hit.n = 0;
  for (const [x, z] of list) {
    const t = x * -nz + z * nx;
    if (t < lo) {
      lo = t;
      hit.x[0] = x;
      hit.z[0] = z;
    }
    if (t > hi) {
      hi = t;
      hit.x[1] = x;
      hit.z[1] = z;
    }
  }
  hit.n = hi - lo > 0.02 ? 2 : 1;
  for (let k = 0; k < hit.n; k++) {
    const [x, z] = [hit.x[k]!, hit.z[k]!];
    hit.x[k] = bx + c * x + s * z;
    hit.z[k] = bz - s * x + c * z;
  }
  hit.nx = c * nx + s * nz;
  hit.nz = -s * nx + c * nz;
  hit.deep = best;
  return true;
}

/** Walls, posts and other vehicles. */
function collide(d: Drive, s: Spec, g: Ground, others: readonly Drive[], wake: (d: Drive) => void): void {
  const b = g.coll.data;
  const mid = P[1]! - s.high * R[4]!;
  // What the wheels can climb does not hold up the body either, however far the springs are pressed in.
  const low = Math.max(mid, d.wheels.reduce((a, w) => a + (w.load > 0 ? w.floor : mid) / 4, 0)) + CLIMB;
  const top = mid + HIGH;
  let fresh = false;
  const outline = (): void => {
    if (fresh) return;
    fresh = true;
    const l = 1 / Math.hypot(R[2]!, R[8]!);
    const [bx, bz] = [R[2]! * l, R[8]! * l];
    OUTLINE[d.kind].forEach(([x, z], k) => {
      C[k * 2] = P[0]! + bz * x + bx * (z - s.aft);
      C[k * 2 + 1] = P[2]! - bx * x + bz * (z - s.aft);
    });
  };
  for (const k of near) {
    const o = k * 6;
    if (b[o + 4]! <= low || b[o + 1]! >= top) continue;
    const [x0, z0, x1, z1] = [b[o]!, b[o + 2]!, b[o + 3]!, b[o + 5]!];
    if (Math.max(x0 - P[0]!, P[0]! - x1) > 3.3 || Math.max(z0 - P[2]!, P[2]! - z1) > 3.3) continue;
    outline();
    const hidden = (x: number, z: number): boolean => near.some((j) => {
      const q = j * 6;
      return j !== k && b[q + 4]! > low && b[q + 1]! < top && x > b[q]! && x < b[q + 3]! && z > b[q + 2]! && z < b[q + 5]!;
    });
    if (overlap((x0 + x1) / 2, (z0 + z1) / 2, 1, 0, (x1 - x0) / 2, (z1 - z0) / 2, hidden)) {
      bounce(d, s, null, Math.min(b[o + 4]!, mid + 0.62));
      fresh = false;
    }
  }
  for (const q of others) {
    if (q.at.y + HIGH <= low || q.at.y + CLIMB >= top || Math.hypot(q.at.x - P[0]!, q.at.z - P[2]!) > 6.5) continue;
    outline();
    const { side, front, back } = SHAPES[q.kind];
    const yaw = yawOf(q.at);
    const [c, z] = [Math.cos(yaw), Math.sin(yaw)];
    // As high as the centre of gravity, like the outline of this one: a body that leans is not where its wheels are.
    const { high, aft } = SPEC[q.kind];
    const { qx, qy, qz, qw } = q.at;
    const m = (front + back) / 2 - aft;
    const x = q.at.x + 2 * (qx * qy - qw * qz) * high + 2 * (qx * qz + qw * qy) * aft;
    const y = q.at.z + 2 * (qy * qz + qw * qx) * high + (1 - 2 * (qx * qx + qy * qy)) * aft;
    if (overlap(x + z * m, y + c * m, c, z, side, (back - front) / 2, null)) {
      wake(q);
      bounce(d, s, q, mid + 0.6);
      fresh = false;
    }
  }
}
/** Takes away the speed into what was hit, rubs along it and moves the vehicle out again. */
function bounce(d: Drive, s: Spec, o: Drive | null, high: number): void {
  const { nx, nz, deep, n } = hit;
  for (let round = 0; round < 2; round++)
    for (let k = 0; k < n; k++) {
      const x = hit.x[k]! - P[0]!;
      const y = high - P[1]!;
      const z = hit.z[k]! - P[2]!;
      const vx = d.vx + d.wy * z - d.wz * y - (o ? o.vx + o.wy * (hit.z[k]! - o.at.z) : 0);
      const vz = d.vz + d.wx * y - d.wy * x - (o ? o.vz - o.wy * (hit.x[k]! - o.at.x) : 0);
      const into = vx * nx + vz * nz;
      if (into >= 0) continue;
      const w = spinBy(s, y * nz, z * nx - x * nz, -y * nx);
      const easy = 1 / s.mass + (w[1]! * z - w[2]! * y) * nx + (w[0]! * y - w[1]! * x) * nz + (o ? 1.35 / SPEC[o.kind].mass : 0);
      // Bumpers spring back from a nudge, sheet metal that folds does not.
      const j = (-into * (1 + 0.2 * clamp((into + 8) / 6, 0.2, 1) * clamp(-into - 0.6, 0, 1))) / easy;
      const along = vx * -nz + vz * nx;
      const rub = clamp(-along / easy, -0.32 * j, 0.32 * j);
      const [jx, jz] = [nx * j - nz * rub, nz * j + nx * rub];
      d.vx += jx / s.mass;
      d.vz += jz / s.mass;
      const a = spinBy(s, y * jz, z * jx - x * jz, -y * jx);
      d.wx += a[0]!;
      d.wy += a[1]!;
      d.wz += a[2]!;
      if (o) shove(o, hit.x[k]!, high, hit.z[k]!, -jx, 0, -jz);
      d.crash += j / s.mass;
      d.crashAt[0] = hit.x[k]!;
      d.crashAt[1] = high;
      d.crashAt[2] = hit.z[k]!;
    }
  const out = Math.max(0, deep - 0.003) * (o ? 0.2 : 0.8);
  if (!out) return;
  P[0]! += nx * out;
  P[2]! += nz * out;
  d.at.x += nx * out;
  d.at.z += nz * out;
  // The tyres stand on the ground meanwhile, so their rubber is stretched by that.
  const along = -(R[2]! * nx + R[8]! * nz) * out;
  const across = (R[0]! * nx + R[6]! * nz) * out;
  for (const w of d.wheels) {
    const [c, z] = [Math.cos(w.turn), Math.sin(w.turn)];
    w.ex += along * c - across * z;
    w.ey += across * c + along * z;
  }
}
/** Pushes a vehicle at a point of the world, for the other one in a collision. */
function shove(d: Drive, x: number, y: number, z: number, jx: number, jy: number, jz: number): void {
  const s = SPEC[d.kind];
  const keep = R.slice();
  rows(d.at);
  const p = d.at;
  const a = x - p.x - R[1]! * s.high - R[2]! * s.aft;
  const b = y - p.y - R[4]! * s.high - R[5]! * s.aft;
  const c = z - p.z - R[7]! * s.high - R[8]! * s.aft;
  d.vx += jx / s.mass;
  d.vy += jy / s.mass;
  d.vz += jz / s.mass;
  const w = spinBy(s, b * jz - c * jy, c * jx - a * jz, a * jy - b * jx);
  d.wx += w[0]!;
  d.wy += w[1]!;
  d.wz += w[2]!;
  d.still = 0;
  R.set(keep);
}

