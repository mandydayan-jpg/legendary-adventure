import { clamp } from './math.ts';

/** Getting into a vehicle, sitting at its wheel and getting out again. Everything is a function of time, so it can run backwards when somebody changes their mind. */
export type Phase = 'walk' | 'enter' | 'seat' | 'exit';
/** Seconds until the driver sits with both hands on the wheel, and until he stands beside the closed door. */
export const ENTER_SEC = 2.8;
export const EXIT_SEC = 2.2;
/** Somebody who has got out looks past the door, this far to the left of the axis of the vehicle, radians. */
export const EXIT_YAW = (24 * Math.PI) / 180;
/** A movement that is called off runs back a little faster. */
export const BACK_RATE = 1.35;

/** From when to when each part of the way lasts, seconds. */
export const ENTER = { approach: [0, 0.5], handle: [0.12, 0.48], latch: [0.48, 0.6], open: [0.56, 1.1], step: [0.94, 1.82], settle: [1.7, 2.35], close: [1.86, 2.34], wheel: [2.1, ENTER_SEC] } as const;
export const EXIT = { release: [0, 0.4], open: [0.24, 0.74], step: [0.62, 1.5], shut: [1.45, 2], turn: [1.2, EXIT_SEC] } as const;
/** What the player is told and what the tests count, in their order. */
export type RideStep = 'APPROACH' | 'HANDLE' | 'OPEN' | 'STEP_IN' | 'SETTLE' | 'CLOSE' | 'WHEEL';
export function stepAt(t: number): RideStep {
  const e = ENTER;
  return t < e.handle[1] * 0.6 ? 'APPROACH' : t < e.latch[1] ? 'HANDLE' : t < e.step[0] ? 'OPEN' : t < e.step[1] ? 'STEP_IN' : t < e.close[0] + 0.1 ? 'SETTLE' : t < e.close[1] ? 'CLOSE' : 'WHEEL';
}

/** Moments that are heard: a hand on the handle, the door springs open, somebody drops into the seat or steps on the ground, the door falls shut. */
export type RideCue = 'HANDLE' | 'OPEN' | 'SIT' | 'GROUND' | 'SHUT';
const CUES: Record<'enter' | 'exit', readonly (readonly [number, RideCue, RideCue | null])[]> = {
  // Seconds, what is heard on the way, and on the way back.
  enter: [[ENTER.latch[0], 'HANDLE', null], [ENTER.open[0] + 0.02, 'OPEN', 'SHUT'], [ENTER.step[1] - 0.12, 'SIT', 'GROUND'], [ENTER.close[1], 'SHUT', 'OPEN']],
  exit: [[EXIT.open[0] + 0.02, 'OPEN', 'SHUT'], [EXIT.step[1] - 0.16, 'GROUND', 'SIT'], [EXIT.shut[1], 'SHUT', 'OPEN']],
};
/** What is heard between two moments. Time that runs backwards passes the same places the other way round. */
export function cues(p: 'enter' | 'exit', a: number, b: number): RideCue[] {
  const out: RideCue[] = [];
  for (const [t, on, off] of CUES[p]) {
    if (a < t && b >= t) out.push(on);
    else if (off && a >= t && b < t) out.push(off);
  }
  return out;
}

export const ease = (t: number): number => t * t * (3 - 2 * t);
/** Soft at both ends without a jump in the acceleration. */
export const glide = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
/** 0 before the first, 1 after the second moment. */
export const span = (t: number, [a, b]: readonly [number, number]): number => ease(clamp((t - a) / (b - a), 0, 1));

/** Share that the driver's door is open. */
export function doorAt(p: Phase, t: number): number {
  if (p === 'enter') return span(t, ENTER.open) * (1 - pull(t, ENTER.close));
  if (p === 'exit') return span(t, EXIT.open) * (1 - pull(t, EXIT.shut));
  return 0;
}
/** A door that is pulled shut gets faster until it falls into the lock. */
const pull = (t: number, [a, b]: readonly [number, number]): number => {
  const k = clamp((t - a) / (b - a), 0, 1);
  return k * k * (1.6 - 0.6 * k);
};
/** Share of the way from beside the door into the seat. */
export function seatAt(p: Phase, t: number): number {
  if (p === 'enter') return span(t, ENTER.step);
  if (p === 'exit') return 1 - span(t, EXIT.step);
  return p === 'seat' ? 1 : 0;
}
/** Hands on the steering wheel, 0 = still below the edge of the picture. */
export function handsAt(p: Phase, t: number): number {
  if (p === 'enter') return span(t, ENTER.wheel);
  if (p === 'exit') return 1 - span(t, EXIT.release);
  return p === 'seat' ? 1 : 0;
}

/** Someone with their feet at x, z (axes of the vehicle) who looks along dx, dz can take hold of the driver's door. */
export function canReach(x: number, z: number, dx: number, dz: number): boolean {
  const hx = -0.95 - x;
  const hz = -0.1 - z;
  const d = Math.hypot(hx, hz);
  return x < -0.9 && d < 1.7 && (hx * dx + hz * dz) / Math.max(d, 1e-6) > 0.35;
}

/** Farthest turn of the steering wheel, radians: hands that do not change over follow it up to here. The same as the last entry of data/steering.json. */
export const FULL_LOCK = Math.PI / 3;
/** Turn of the steering wheel after dt seconds, radians. want: -1 to 1, right to left. It comes back by itself, as a rolling vehicle would do it. */
export function steerTo(now: number, want: number, dt: number, lock: number): number {
  const goal = clamp(want, -1, 1) * lock;
  const rate = want ? 1.9 : 1.5;
  return now + clamp((goal - now) * (1 - Math.exp(-9 * dt)), -rate * dt, rate * dt);
}

/** What somebody at or on the way to a steering wheel is doing. */
export interface Ride {
  vehicle: number;
  phase: Exclude<Phase, 'walk'>;
  /** Seconds in this phase. */
  t: number;
  /** The player has called it off, time runs backwards. */
  back: boolean;
  /** Gets out as soon as the vehicle stands still. */
  leaving: boolean;
  /** Where the feet stood when it began, or will stand at the end, and the view there. */
  x: number;
  y: number;
  z: number;
  yaw: number;
}
