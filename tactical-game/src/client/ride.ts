import * as THREE from 'three';
import type { Phase } from '../shared/ride.ts';
import { ENTER, ENTER_SEC, EXIT, EXIT_YAW, seatAt, span } from '../shared/ride.ts';
import { BESIDE_DOOR } from '../shared/vehicles.ts';

export type { Phase } from '../shared/ride.ts';
export { canReach, doorAt, ENTER_SEC, EXIT_SEC, handsAt, seatAt, steerTo } from '../shared/ride.ts';

const RAD = Math.PI / 180;
/** Head of someone who stands beside the open door, and the point below the edge of the roof that he ducks through. Axes of the vehicle: x right, y up, z back. */
const STAND = new THREE.Vector3(BESIDE_DOOR.x, 1.62, BESIDE_DOOR.z);
const DUCK = new THREE.Vector3(-0.95, 1.36, -0.35);
const A = new THREE.Vector3();
/** Way of the upright body. outside: eye where the player stood when it began or will stand at the end, seat: eye of the driver, both in the axes of the vehicle. */
export function wayAt(p: Phase, t: number, outside: THREE.Vector3, seat: THREE.Vector3, to: THREE.Vector3): THREE.Vector3 {
  const beside = p === 'enter' ? span(t, ENTER.approach) : p === 'exit' ? 1 - span(t, EXIT.turn) : p === 'seat' ? 1 : 0;
  A.lerpVectors(outside, STAND, beside);
  const k = seatAt(p, t);
  const q = 1 - k;
  return to.set(0, 0, 0).addScaledVector(A, q * q).addScaledVector(DUCK, 2 * q * k).addScaledVector(seat, k * k);
}
/** Place of the eye on the way: the same, bent towards the handle outside and towards the open door inside. */
export function eyeAt(p: Phase, t: number, outside: THREE.Vector3, seat: THREE.Vector3, to: THREE.Vector3): THREE.Vector3 {
  wayAt(p, t, outside, seat, to).addScaledVector(BOW, HANDS.bow(p, t));
  const l = leanAt(p, t);
  if (l > 0) to.sub(NECK).add(A.copy(NECK).applyMatrix4(torso(l, M)));
  return to;
}

/** From beside the door the head comes down and forward so far that the arm reaches the handle. */
const BOW = new THREE.Vector3(0.17, -0.08, -0.1);
/** The driver bends at the hip to reach the open door: hip and neck of the upright body, then degrees to the left, forward, and the left shoulder ahead of the right one. */
const HIP = new THREE.Vector3(-0.37, 0.9, 0);
const NECK = new THREE.Vector3(-0.37, 1.429, 0.125);
const BEND = { left: 22 * RAD, ahead: 20 * RAD, twist: 18 * RAD };
const M = new THREE.Matrix4();
const E = new THREE.Euler();
const B = new THREE.Vector3();
/** What the leaning driver does to every point above his hips. l: 0 = upright, 1 = all the way out to the door. */
export function torso(l: number, out: THREE.Matrix4): THREE.Matrix4 {
  out.makeRotationFromEuler(E.set(-BEND.ahead * l, -BEND.twist * l, BEND.left * l, 'ZXY'));
  return out.setPosition(B.copy(HIP).applyMatrix4(out).negate().add(HIP));
}
/** Seconds of everything the arms do besides the steering wheel. A pair is a way there, two pairs are a way there and back. */
const ARMS = {
  outer: [0.08, 0.47, 0.74, 1], bow: [0.08, 0.46, 0.62, 0.98],
  lean: { enter: [1.3, 1.78, 1.96, 2.4], exit: [0.2, 0.6, 0.72, 1.2] },
  lever: { enter: [1.5, 1.86], exit: [0.5, 0.82] },
  left: { enter: [2.3, ENTER_SEC], exit: [0, 0.25] }, right: { enter: [1.6, 2.1], exit: [0.42, 0.78] },
} as const;
const there = (t: number, [a, b, c, d]: readonly [number, number, number, number]): number => span(t, [a, b]) * (1 - span(t, [c, d]));
/** 1 = the driver leans out to the door. */
export const leanAt = (p: Phase, t: number): number => (p === 'enter' ? there(t, ARMS.lean.enter) : p === 'exit' ? there(t, ARMS.lean.exit) * seatAt(p, t) : 0);
export const HANDS = {
  /** Someone outside bends towards the handle. */
  bow: (p: Phase, t: number): number => (p === 'enter' ? there(t, ARMS.bow) : 0),
  /** Left hand on the handle outside, 0 = below the edge of the picture. */
  outer: (p: Phase, t: number): number => (p === 'enter' ? there(t, ARMS.outer) : 0),
  /** Left hand on the lever inside, 0 = beside the seat. */
  lever: (p: Phase, t: number): number => (p === 'enter' ? span(t, ARMS.lever.enter) : p === 'exit' ? 1 - span(t, ARMS.lever.exit) : 1),
  /** Hands on the steering wheel. The left one comes from the lever and goes back to it, the right one lies on the thigh before and after. */
  left: (p: Phase, t: number): number => (p === 'enter' ? span(t, ARMS.left.enter) : p === 'exit' ? 1 - span(t, ARMS.left.exit) : p === 'seat' ? 1 : 0),
  right: (p: Phase, t: number): number => (p === 'enter' ? span(t, ARMS.right.enter) : p === 'exit' ? 1 - span(t, ARMS.right.exit) : p === 'seat' ? 1 : 0),
} as const;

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
const WAY_IN: readonly Key[] = [[0.74, -68, -36, 0], [1.08, -62, -22, 0.6], [1.4, -40, -19, -3.6], [1.74, -2, -20, -1.6], [2.02, 27, -27, 0.8], [2.62, 0, FIRST / RAD, 0]];
const WAY_OUT: readonly Key[] = [[0.3, 38, -30, -0.4], [0.8, 66, -22, 2.6], [1.25, 58, -11, 0.8], [1.66, 27, -14, 0]];
/** The handle has to be in the picture, somebody who already sees it does not turn the head for it. */
const HANDLE = { from: 0.44, yaw: [-80, -50], pitch: [-52, -40] } as const;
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
