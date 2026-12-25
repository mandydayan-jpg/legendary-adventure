import * as THREE from 'three';
import type { Phase } from '../shared/ride.ts';
import { ENTER, EXIT, seatAt, span } from '../shared/ride.ts';
import { BESIDE_DOOR } from '../shared/vehicles.ts';

export type { Phase } from '../shared/ride.ts';
export { canReach, doorAt, ENTER_SEC, EXIT_SEC, handsAt, seatAt, steerTo } from '../shared/ride.ts';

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
