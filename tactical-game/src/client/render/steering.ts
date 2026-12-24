import * as THREE from 'three';
import steering from '../../../data/steering.json' with { type: 'json' };
import type { ArmRig, Side } from './arms.ts';
import { ArmPose, Grip } from './arms.ts';
import { reachOf, swingTo } from './ik.ts';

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
/** Upper arm of the driver from joint to joint, metres. */
export const UPPER_ARM = steering.upper;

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

export interface WheelArm {
  pose: ArmPose;
  /** The hold seen from its anchor on the rim. */
  held: Grip;
  /** The same in the axes of the vehicle. */
  now: Grip;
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
      return { pose: new ArmPose(rig), held, now, shoulder: at(steering.shoulder), pole: at(steering.pole), reach: reachOf(rig.upper, rig.fore, steering.bend) };
    };
    this.arms = { L: make('L'), R: make('R') };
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
      const swing = swingTo(a.shoulder, a.now.wrist, a.pole, side === 'L');
      a.pose.solve(a.now, a.shoulder, swing, [swing, swing], a.reach);
    }
  }
}
const ALONG = new THREE.Vector3(0, 1, 0);
const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const P = new THREE.Quaternion();
const V = new THREE.Vector3();
