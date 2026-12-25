import * as THREE from 'three';
import type { ArmRig } from './arms.ts';
import { ArmPose, Grip } from './arms.ts';
import { HOLDS } from './holds.ts';
import { REACH } from './ik.ts';
import { basis } from './steering.ts';

/** The left hand on the handles of the driver's door, outside and inside. Axes of the vehicle: x right, y up, z back. Nothing here draws, the tests run the same code as the game. */

const RAD = Math.PI / 180;
type V3 = readonly [number, number, number];
interface Way {
  /** The hand comes to the handle from here, metres from its hold on the closed door: outside from below, inside from above. */
  by: V3;
  /** The fingers close on the last part of the way. Before that they are bent by this share of the hold. */
  close: number;
  curl: number;
  /** Hooked fingers turn about the handle while the door swings, so the wrist does not have to do all of it: their middle, then degrees to the left with the door shut and all the way open. */
  about: V3;
  turn: readonly [number, number];
}
/** How far the door opens at most, radians. */
const WIDE = 64 * RAD;
const WAYS: Readonly<Record<keyof typeof HOLDS, Way>> = {
  OUTER: { by: [-0.07, -0.055, 0.03], close: 0.72, curl: 0.35, about: [-0.92, 0.956, -0.04], turn: [0, 0] },
  INNER: { by: [0.055, 0.05, 0.03], close: 0.72, curl: 0.35, about: [-0.84, 1.024, -0.468], turn: [-20, 10] },
};
const smooth = THREE.MathUtils.smoothstep;

/** A hand on a handle. The door carries it along when it swings. */
export class HandleHand {
  readonly now: Grip;
  readonly held: Grip;
  private readonly way: Way;
  private readonly hinge: readonly [number, number];

  constructor(rig: ArmRig, name: keyof typeof HOLDS, hinge: readonly [number, number]) {
    this.held = rig.gripOf(HOLDS[name]);
    this.now = new Grip(rig.bones);
    this.way = WAYS[name];
    this.hinge = hinge;
  }

  /** open: how far the door is open, radians. on: 1 = holds the handle, 0 = still at `from`, in between on its way. */
  solve(open: number, on: number, from: { wrist: THREE.Vector3; hand: THREE.Quaternion }): Grip {
    const { now, held, way, hinge } = this;
    // The door opens to the left and forward.
    Q.setFromAxisAngle(UP, -open);
    QV.setFromAxisAngle(UP, (way.turn[0] + (way.turn[1] - way.turn[0]) * Math.min(1, open / WIDE)) * RAD);
    const w = now.wrist.copy(held.wrist).sub(A.set(...way.about)).applyQuaternion(QV).add(A);
    w.set(w.x - hinge[0], w.y, w.z - hinge[1]).applyQuaternion(Q).add(A.set(hinge[0], 0, hinge[1]));
    Q.multiply(QV);
    now.hand.copy(Q).multiply(held.hand);
    now.joints.forEach((q, i) => q.copy(held.joints[i]!));
    if (on >= 1) return now;
    const k = on;
    const q = 1 - k;
    B.set(...way.by).applyQuaternion(Q).add(now.wrist);
    now.wrist.multiplyScalar(k * k).addScaledVector(B, 2 * q * k).addScaledVector(from.wrist, q * q);
    now.hand.slerp(from.hand, 1 - smooth(k, 0, 0.8));
    const f = way.curl + (1 - way.curl) * smooth(k, way.close, 1);
    for (const j of now.joints) j.slerp(FLAT, 1 - f);
    return now;
  }
}

/** Hand below the edge of the picture, seen from the eye of someone who stands beside the door: x right, y up, z back. Then where the fingers and the palm point. */
const AWAY: V3 = [-0.15, -0.62, -0.08];
const AWAY_FINGERS: V3 = [0.15, 0.1, -1];
const AWAY_PALM: V3 = [0.85, 0.5, 0];
/** Neck under the eye, and the left shoulder beside the neck. The arm that reaches out takes its shoulder along. */
const NECK: V3 = [0, -0.164, 0.041];
const SHOULDER: V3 = [-0.19, -0.074, -0.05];
const FORWARD = 0.07;

/** Left arm of someone who stands beside the door and opens it. */
export class OuterArm {
  readonly pose: ArmPose;
  readonly hand: HandleHand;
  readonly shoulder = new THREE.Vector3();
  private readonly from = { wrist: new THREE.Vector3(), hand: new THREE.Quaternion() };
  private readonly rest: THREE.Quaternion;

  constructor(rig: ArmRig, hinge: readonly [number, number]) {
    this.pose = new ArmPose(rig);
    this.hand = new HandleHand(rig, 'OUTER', hinge);
    this.rest = basis(rig.d.clone(), rig.n.clone()).invert();
  }

  /** eye, yaw, pitch: where the head is and where it turns by itself. What the player adds with the mouse does not move the body. */
  solve(open: number, on: number, eye: THREE.Vector3, yaw: number, pitch: number): ArmPose {
    const { shoulder, from, pose, hand } = this;
    QV.setFromAxisAngle(UP, yaw);
    shoulder.set(...NECK).applyEuler(E.set(pitch, yaw, 0, 'YXZ')).add(eye).add(A.set(...SHOULDER).applyQuaternion(QV));
    from.wrist.set(...AWAY).applyQuaternion(QV).add(eye);
    from.hand.copy(basis(B.set(...AWAY_FINGERS), A.set(...AWAY_PALM))).premultiply(QV).multiply(this.rest);
    const now = hand.solve(open, on, from);
    // What is out of reach is not touched yet.
    const { rig } = pose;
    const most = (rig.upper + rig.fore) * REACH + FORWARD;
    const far = A.subVectors(now.wrist, shoulder).length();
    if (far > most) now.wrist.copy(shoulder).addScaledVector(A, most / far);
    return pose.solve(now, shoulder, 10);
  }
}

const UP = new THREE.Vector3(0, 1, 0);
const FLAT = new THREE.Quaternion();
const A = new THREE.Vector3();
const B = new THREE.Vector3();
const Q = new THREE.Quaternion();
const QV = new THREE.Quaternion();
const E = new THREE.Euler();
