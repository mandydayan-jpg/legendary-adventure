import * as THREE from 'three';
import steering from '../../../data/steering.json' with { type: 'json' };
import type { ArmRig, Side } from './arms.ts';
import { ArmPose, Grip } from './arms.ts';
import { REACH, reachOf, swingTo } from './ik.ts';

/** Steering wheel on its column and the arms that follow it. Nothing here draws, the tests run the same code as the game. */

const RAD = Math.PI / 180;
const SIDES = ['L', 'R'] as const;
type V3 = [number, number, number];
export interface WheelMeta {
  /** Eye of the driver and middle of the steering wheel in the axes of the vehicle: x right, y up, z back. */
  eye: V3;
  hub: V3;
  /** Degrees that the top of the wheel leans away from the driver. */
  lean: number;
  /** Radius of the rim and of its tube, metres. */
  rim: number;
  tube: number;
}
/** Places of the hands on the rim seen by the driver, degrees: 0 = right, 90 = top. */
const ANCHOR: Readonly<Record<Side, number>> = { L: 167, R: 13 };
/** Farthest turn of the wheel that is shown, radians. Both hands stay on their anchors up to here. More would need hands that change over, which is not implemented. */
export const FULL_LOCK = steering.turn[steering.turn.length - 1]! * RAD;

export class WheelAxes {
  /** Fixed end of the steering column in the middle of the wheel, leaning with it. */
  readonly column = new THREE.Object3D();
  /** Turns about its own z axis with the steering. The hands hold on to its two children. */
  readonly wheel = new THREE.Object3D();
  readonly grips: Readonly<Record<Side, THREE.Object3D>> = { L: new THREE.Object3D(), R: new THREE.Object3D() };

  constructor(m: WheelMeta) {
    const { column, wheel } = this;
    column.name = 'SteeringColumn';
    column.position.set(...m.hub);
    column.rotation.x = -m.lean * RAD;
    wheel.name = 'SteeringWheel';
    column.add(wheel);
    for (const side of SIDES) {
      const a = this.grips[side];
      const w = ANCHOR[side] * RAD;
      a.name = `SteeringWheel_Grip_${side}`;
      a.position.set(Math.cos(w) * m.rim, Math.sin(w) * m.rim, 0);
      a.rotation.z = w;
      a.updateMatrix();
      wheel.add(a);
    }
  }
}

/** Value of a table with even steps. */
function table(list: readonly number[], turn: number): number {
  const { turn: t } = steering;
  const x = THREE.MathUtils.clamp((turn / RAD - t[0]!) / (t[1]! - t[0]!), 0, t.length - 1);
  const i = Math.min(t.length - 2, Math.floor(x));
  const f = x - i;
  return list[i]! * (1 - f) + list[i + 1]! * f;
}

/** Way of the left hand from the thigh to the wheel, the right one is its mirror image. tests/steering.test.ts checks it against the rim and the legs. */
export const WAY = {
  /** Hand flat on the thigh: wrist from the eye, direction of the fingers and of the palm, in the axes of the vehicle. */
  wrist: [-0.22, -0.45, -0.14], fingers: [0, 0, -1], palm: [0, -1, 0],
  /** On its way up it passes here, metres from its place on the rim: outwards and towards the driver. The open fingers go round the outside of the rim. */
  out: 0.14, back: 0.1,
  /** How much earlier than its place the hand has its final direction, and the share of the way after which the fingers close. */
  turn: 1, close: 0.85,
  /** Curl of the fingers before they close, as a share of the hold. */
  curl: 0.12,
  /** Share of the way until fingers that held something else have let go of it. */
  free: 0.3,
};

/** Where a hand is before it goes to the wheel, in the axes of the vehicle. */
export interface Start {
  wrist: THREE.Vector3;
  hand: THREE.Quaternion;
  /** Fingers that hold something let go of it first. */
  joints?: THREE.Quaternion[];
}
export interface WheelArm {
  pose: ArmPose;
  /** The hold seen from its anchor on the rim. */
  held: Grip;
  /** The same in the axes of the vehicle. */
  now: Grip;
  /** The hand on the thigh of the upright driver. */
  lap: Start;
  /** Something else that the hand holds before, for example the lever of the door. */
  from: Start | null;
  /** 1 = the hand holds the wheel, 0 = it is still where it starts. */
  on: number;
  /** Degrees that the elbow may go out from its pole target while the hand holds something else. */
  free: number;
  shoulder: THREE.Vector3;
  /** The elbow always points to this place. */
  pole: THREE.Vector3;
  reach: number;
}

/**
 * Each hand is fixed to its anchor (SteeringWheel_Grip_L and SteeringWheel_Grip_R) and is carried round by the wheel. It may turn a little about the
 * tube of the rim, as a real grip does, which keeps the wrist inside its limits. The elbow follows by IK with a pole target and stays bent: before an arm
 * gets too straight, its shoulder comes forward. The right arm does the same as the left one in a mirror. tools/steer.py worked out the numbers.
 */
export class WheelArms {
  readonly arms: Readonly<Record<Side, WheelArm>>;
  /** Moves shoulders, elbows and thighs of the upright driver along with his body. */
  readonly body = new THREE.Matrix4();
  private readonly axes: WheelAxes;

  constructor(axes: WheelAxes, meta: WheelMeta, rigs: Readonly<Record<Side, ArmRig>>) {
    this.axes = axes;
    const make = (side: Side): WheelArm => {
      const rig = rigs[side];
      const at = (v: readonly number[]): THREE.Vector3 => new THREE.Vector3(meta.eye[0] + v[0]! * (side === 'R' ? -1 : 1), meta.eye[1] + v[1]!, meta.eye[2] + v[2]!);
      const held = rig.grip('WHEEL');
      const anchor = axes.grips[side];
      const back = Q.copy(anchor.quaternion).invert();
      held.wrist.sub(anchor.position).applyQuaternion(back);
      held.hand.premultiply(back);
      const now = new Grip(rig.bones);
      now.copy(held);
      const k = side === 'R' ? -1 : 1;
      const lap = { wrist: at(WAY.wrist), hand: basis(new THREE.Vector3(WAY.fingers[0]! * k, WAY.fingers[1], WAY.fingers[2]), new THREE.Vector3(WAY.palm[0]! * k, WAY.palm[1], WAY.palm[2])).multiply(basis(rig.d.clone(), rig.n.clone()).invert()) };
      return { pose: new ArmPose(rig), held, now, lap, from: null, on: 1, free: 0, shoulder: at(steering.shoulder), pole: at(steering.pole), reach: reachOf(rig.upper, rig.fore, steering.bend) };
    };
    this.arms = { L: make('L'), R: make('R') };
  }

  /** Both hands at once: 1 = they hold the wheel, 0 = they lie on the thighs, in between they are on their way. */
  set reach(k: number) {
    this.arms.L.on = this.arms.R.on = k;
  }

  /** Puts both arms on the wheel as it stands now. */
  solve(): void {
    const { column, wheel, grips } = this.axes;
    const turn = wheel.rotation.z;
    column.updateMatrix();
    wheel.updateMatrix();
    for (const side of SIDES) {
      const a = this.arms[side];
      // Column, wheel, anchor, then the hand turned about the tube of the rim.
      M.multiplyMatrices(column.matrix, wheel.matrix).multiply(grips[side].matrix);
      Q.setFromRotationMatrix(M).multiply(P.setFromAxisAngle(ALONG, table(steering.pivot, side === 'L' ? turn : -turn) * RAD));
      a.now.wrist.copy(a.held.wrist).applyQuaternion(Q).add(V.setFromMatrixPosition(M));
      a.now.hand.copy(Q).multiply(a.held.hand);
      a.now.joints.forEach((q, i) => q.copy(a.held.joints[i]!));
      if (a.on < 1) this.approach(a);
      S.copy(a.shoulder).applyMatrix4(this.body);
      const swing = swingTo(S, a.now.wrist, V.copy(a.pole).applyMatrix4(this.body), side === 'L');
      // An arm that reaches for something else may get straighter than one that steers.
      a.pose.solve(a.now, S, swing, [swing, swing + a.free], a.from ? a.reach + (REACH - a.reach) * (1 - a.on) : a.reach);
    }
  }

  /** Moves a hand back from its hold towards where it starts. M is still the place of its anchor. */
  private approach(a: WheelArm): void {
    const k = a.on;
    const q = 1 - k;
    if (!a.from) {
      LAP.wrist.copy(a.lap.wrist).applyMatrix4(this.body);
      LAP.hand.copy(a.lap.hand).premultiply(P.setFromRotationMatrix(this.body));
    }
    const from = a.from ?? LAP;
    const { wrist, hand, joints } = a.now;
    const e = M.elements;
    V.set(e[0]! * WAY.out + e[8]! * WAY.back, e[1]! * WAY.out + e[9]! * WAY.back, e[2]! * WAY.out + e[10]! * WAY.back).add(wrist);
    wrist.multiplyScalar(k * k).addScaledVector(V, 2 * q * k).addScaledVector(from.wrist, q * q);
    // slerpQuaternions overwrites its own quaternion first, so the hold is the start and the way is counted from the other end.
    hand.slerp(from.hand, 1 - Math.min(1, k * WAY.turn));
    const f = WAY.curl + (1 - WAY.curl) * THREE.MathUtils.smoothstep(k, WAY.close, 1);
    const loose = from.joints ? 1 - THREE.MathUtils.smoothstep(k, 0, WAY.free) : 0;
    joints.forEach((j, i) => {
      j.slerp(OPEN, 1 - f);
      if (loose > 0) j.slerp(from.joints![i]!, loose);
    });
  }
}
/** Turn that has x along the fingers and z out of the palm. */
export function basis(fingers: THREE.Vector3, palm: THREE.Vector3): THREE.Quaternion {
  const x = fingers.normalize();
  const z = palm.addScaledVector(x, -palm.dot(x)).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, new THREE.Vector3().crossVectors(z, x), z));
}
const LAP: Start = { wrist: new THREE.Vector3(), hand: new THREE.Quaternion() };
const S = new THREE.Vector3();
const OPEN = new THREE.Quaternion();
const ALONG = new THREE.Vector3(0, 1, 0);
const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const P = new THREE.Quaternion();
const V = new THREE.Vector3();
