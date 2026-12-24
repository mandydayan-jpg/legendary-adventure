import * as THREE from 'three';
import { clamp } from '../shared/math.ts';
import { BESIDE_DOOR } from '../shared/vehicles.ts';

/** Getting into a vehicle, sitting in it and getting out again. Everything here is a function of time, so the tests run it without a picture. */
export type Phase = 'walk' | 'enter' | 'seat' | 'exit';
/** Seconds until the driver sits with both hands on the wheel, and until he stands beside the closed door. */
export const ENTER_SEC = 1.9;
export const EXIT_SEC = 1.7;

const ease = (t: number): number => t * t * (3 - 2 * t);
/** 0 before a, 1 after b, soft at both ends. */
const span = (t: number, a: number, b: number): number => ease(clamp((t - a) / (b - a), 0, 1));

/** Share that the driver's door is open. */
export function doorAt(p: Phase, t: number): number {
  if (p === 'enter') return span(t, 0, 0.55) * (1 - span(t, 1.2, 1.7));
  if (p === 'exit') return span(t, 0, 0.5) * (1 - span(t, 1.15, EXIT_SEC));
  return 0;
}
/** Share of the way from beside the door into the seat. */
export function seatAt(p: Phase, t: number): number {
  if (p === 'enter') return span(t, 0.42, 1.3);
  if (p === 'exit') return 1 - span(t, 0.4, 1.25);
  return p === 'seat' ? 1 : 0;
}
/** Hands on the steering wheel, 0 = still below the edge of the picture. */
export function handsAt(p: Phase, t: number): number {
  if (p === 'enter') return span(t, 1.25, ENTER_SEC);
  if (p === 'exit') return 1 - span(t, 0, 0.4);
  return p === 'seat' ? 1 : 0;
}

/** Head of someone who stands beside the open door, and the point below the edge of the roof that he ducks through. Axes of the vehicle: x right, y up, z back. */
const STAND = new THREE.Vector3(BESIDE_DOOR.x, 1.62, BESIDE_DOOR.z);
const DUCK = new THREE.Vector3(-0.95, 1.36, -0.35);
const A = new THREE.Vector3();
/** Place of the eye on the way. out: place where the player stood when it began or will stand at the end, seat: eye of the driver, both in the axes of the vehicle. */
export function eyeAt(p: Phase, t: number, outside: THREE.Vector3, seat: THREE.Vector3, to: THREE.Vector3): THREE.Vector3 {
  const beside = p === 'enter' ? span(t, 0, 0.55) : p === 'exit' ? 1 - span(t, 1, EXIT_SEC) : p === 'seat' ? 1 : 0;
  A.lerpVectors(outside, STAND, beside);
  const k = seatAt(p, t);
  const q = 1 - k;
  return to.set(0, 0, 0).addScaledVector(A, q * q).addScaledVector(DUCK, 2 * q * k).addScaledVector(seat, k * k);
}

/** Someone with their feet at x, z (axes of the vehicle) who looks along dx, dz can take hold of the driver's door. */
export function canReach(x: number, z: number, dx: number, dz: number): boolean {
  const hx = -0.95 - x;
  const hz = -0.1 - z;
  const d = Math.hypot(hx, hz);
  return x < -0.9 && d < 1.7 && (hx * dx + hz * dz) / Math.max(d, 1e-6) > 0.35;
}

/** Turn of the steering wheel after dt seconds, radians. want: -1 to 1, right to left. It comes back by itself, as a rolling vehicle would do it. */
export function steerTo(now: number, want: number, dt: number, lock: number): number {
  const goal = clamp(want, -1, 1) * lock;
  const rate = want ? 1.9 : 1.5;
  return now + clamp((goal - now) * (1 - Math.exp(-9 * dt)), -rate * dt, rate * dt);
}
