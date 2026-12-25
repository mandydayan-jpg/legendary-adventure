import * as THREE from 'three';
import type { Phase } from '../shared/ride.ts';
import { ENTER, EXIT, EXIT_YAW, seatAt, span } from '../shared/ride.ts';
import { BESIDE_DOOR } from '../shared/vehicles.ts';

export type { Phase } from '../shared/ride.ts';
export { canReach, doorAt, ENTER_SEC, EXIT_SEC, handsAt, seatAt, steerTo } from '../shared/ride.ts';

const RAD = Math.PI / 180;
/** Head of someone who stands beside the open door, and the point below the edge of the roof that he ducks through. Axes of the vehicle: x right, y up, z back. */
const STAND = new THREE.Vector3(BESIDE_DOOR.x, 1.62, BESIDE_DOOR.z);
const DUCK = new THREE.Vector3(-0.95, 1.36, -0.35);
const A = new THREE.Vector3();
/** Place of the eye on the way. out: place where the player stood when it began or will stand at the end, seat: eye of the driver, both in the axes of the vehicle. */
export function eyeAt(p: Phase, t: number, outside: THREE.Vector3, seat: THREE.Vector3, to: THREE.Vector3): THREE.Vector3 {
  const beside = p === 'enter' ? span(t, ENTER.approach) : p === 'exit' ? 1 - span(t, EXIT.turn) : p === 'seat' ? 1 : 0;
  A.lerpVectors(outside, STAND, beside);
  const k = seatAt(p, t);
  const q = 1 - k;
  return to.set(0, 0, 0).addScaledVector(A, q * q).addScaledVector(DUCK, 2 * q * k).addScaledVector(seat, k * k);
}

/** Direction of a view in the axes of the vehicle, radians: to the left, up, and the head tilted to the left. */
export interface Look {
  yaw: number;
  pitch: number;
  roll: number;
}
/** Down the road with the instruments in the lower half: where a driver looks who has just sat down. */
export const FIRST = -15 * RAD;
/** Seconds, then degrees to the left, up and the tilt of the head. The hands lead, the eyes look at what they are going to do. */
type Key = readonly [number, number, number, number];
const WAY_IN: readonly Key[] = [[1.02, -66, -23, 0.6], [1.4, -42, -18, -3.6], [1.78, -8, -16, -1.6], [2.04, 21, -21, 0.8], [2.5, 0, FIRST / RAD, 0]];
const WAY_OUT: readonly Key[] = [[0.34, 38, -21, -0.4], [0.8, 66, -20, 2.6], [1.25, 58, -11, 0.8], [1.66, 27, -14, 0]];
/** The handle has to be in the picture, somebody who already sees it does not turn the head for it. */
const HANDLE = { from: 0.44, yaw: [-88, -50], pitch: [-42, -29] } as const;
const within = (v: number, [a, b]: readonly [number, number]): number => Math.min(b, Math.max(a, v));

/** Smooth way through values at given moments: no stop in between, no kink, at rest at both ends. */
function through(t: number, at: readonly number[], v: readonly number[]): number {
  const n = at.length - 1;
  if (t <= at[0]!) return v[0]!;
  if (t >= at[n]!) return v[n]!;
  let i = 0;
  while (t > at[i + 1]!) i++;
  const slope = (k: number): number => (k === 0 || k === n ? 0 : (v[k + 1]! - v[k - 1]!) / (at[k + 1]! - at[k - 1]!));
  const h = at[i + 1]! - at[i]!;
  const u = (t - at[i]!) / h;
  const w = 1 - u;
  return w * w * (1 + 2 * u) * v[i]! + u * u * (3 - 2 * u) * v[i + 1]! + h * u * w * (w * slope(i) - u * slope(i + 1));
}

/** Where the head turns on the way in or out. from: view when it began, to: view at the end. What the player adds with the mouse is not part of it. */
export function lookAt(p: 'enter' | 'exit', t: number, from: Look, to: Look, out: Look): Look {
  const mid: readonly Key[] = p === 'enter' ? [[HANDLE.from, within(from.yaw / RAD, HANDLE.yaw), within(from.pitch / RAD, HANDLE.pitch), 0], ...WAY_IN.slice(0, -1)] : WAY_OUT;
  const end = p === 'enter' ? WAY_IN[WAY_IN.length - 1]![0] : EXIT.turn[1];
  const at = [0, ...mid.map((k) => k[0]), end];
  out.yaw = through(t, at, [from.yaw, ...mid.map((k) => k[1] * RAD), to.yaw]);
  out.pitch = through(t, at, [from.pitch, ...mid.map((k) => k[2] * RAD), to.pitch]);
  out.roll = through(t, at, [from.roll, ...mid.map((k) => k[3] * RAD), to.roll]);
  return out;
}
/** View at the end of the way out against the axis of the vehicle: past the door, ready to walk on. */
export const LAST = { yaw: EXIT_YAW, pitch: -3 * RAD } as const;
