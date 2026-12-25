import * as THREE from 'three';
import type { Climb } from '../../shared/climb.ts';
import type { ArmRig, Side } from './arms.ts';
import { ArmPose, Grip } from './arms.ts';
import { REACH as STRETCH } from './ik.ts';
import { basis } from './steering.ts';

/** Arms of someone who climbs: where the hands hold the top of a wall. Nothing here draws, the tests run the same code as the game. */

const RAD = Math.PI / 180;
type V3 = readonly [number, number, number];
/** Hand on the top of a wall: wrist behind its front edge and above it in metres, fingers and palm along (right, up, into the wall), bend of the finger joints in degrees. */
interface Hold {
  into: number;
  up: number;
  fingers: V3;
  palm: V3;
  joints: readonly [number, number, number];
  thumb: number;
}
/** Hooked over the edge while the body hangs below it, and flat on the top while the arm carries the weight. */
const HOOK: Hold = { into: -0.036, up: -0.052, fingers: [0, 0.99, 0.14], palm: [0, -0.14, 0.99], joints: [74, 8, 4], thumb: -8 };
const FLAT: Hold = { into: 0.05, up: 0.03, fingers: [0, -0.02, 1], palm: [0, -1, -0.02], joints: [-9, 0, 0], thumb: -32 };
/** Distance of the hands from the middle of the way, how far they turn outwards on the top, and how much farther in they lie there. A vault only needs the left hand. */
const REACH = { vault: { side: 0.16, out: 24, deep: 0.07 }, pull: { side: 0.2, out: -6, deep: 0 } } as const;
/** In front of the eye, x right, y up, z back: shoulder, and the hand below the edge of the picture. */
const SHOULDER: V3 = [0.185, -0.215, 0.05];
const AWAY: V3 = [0.2, -0.5, -0.12];
/** The shoulder drops onto the arm that carries the body. */
const DROP = 0.09;
/** So far a shoulder comes forward. What is out of reach is not touched yet: the hand stays on its way. */
const FORWARD = 0.07;
const FINGERS = ['f21', 'f31', 'f41', 'f51', 'f22', 'f32', 'f42', 'f52', 'f23', 'f33', 'f43', 'f53'] as const;

class LedgeArm {
  readonly pose: ArmPose;
  readonly now: Grip;
  readonly shoulder = new THREE.Vector3();
  private readonly open: Grip;
  private readonly hook: THREE.Quaternion[];
  private readonly flat: THREE.Quaternion[];
  private readonly rest: THREE.Quaternion;
  private readonly k: number;
  private readonly length: number;

  constructor(rig: ArmRig) {
    this.k = rig.side === 'R' ? 1 : -1;
    this.length = rig.upper + rig.fore;
    this.pose = new ArmPose(rig);
    this.now = new Grip(rig.bones);
    this.open = new Grip(rig.bones);
    this.rest = basis(rig.d.clone(), rig.n.clone()).invert();
    // Bending turns the direction of the hand towards the palm.
    const bend = new THREE.Vector3().crossVectors(rig.d, rig.n).normalize();
    const joints = (h: Hold): THREE.Quaternion[] => {
      const q = this.open.joints.map((j) => j.clone());
      FINGERS.forEach((n, i) => q[rig.names.indexOf(n)]!.setFromAxisAngle(bend, h.joints[Math.floor(i / 4)]! * RAD));
      // The thumb goes to the side, out of the way of the wall.
      q[rig.names.indexOf('t1')]!.setFromAxisAngle(rig.d, h.thumb * RAD * -this.k);
      return q;
    };
    this.hook = joints(HOOK);
    this.flat = joints(FLAT);
  }

  /** press: 0 = hanging from the edge, 1 = pushing down on the top. hands: share of the way from below the picture to the wall. right, into: along the wall and through it. */
  solve(p: Climb, press: number, hands: number, edge: THREE.Vector3, right: THREE.Vector3, into: THREE.Vector3, view: THREE.Matrix4): void {
    const { k, now } = this;
    const { side, out, deep } = REACH[p.high ? 'pull' : 'vault'];
    const mix = (a: number, b: number): number => a + (b - a) * press;
    now.wrist.copy(edge).addScaledVector(right, side * k).addScaledVector(into, mix(HOOK.into, FLAT.into + deep) - 0.05 * press * (1 - press));
    now.wrist.y += mix(HOOK.up, FLAT.up);
    const dir = (v: V3, o: THREE.Vector3): THREE.Vector3 => o.set(0, v[1], 0).addScaledVector(right, v[0]).addScaledVector(into, v[2]);
    const turn = Q.setFromAxisAngle(UP, -out * RAD * k);
    now.hand.copy(basis(dir(HOOK.fingers, A), dir(HOOK.palm, B))).slerp(basis(dir(FLAT.fingers, A), dir(FLAT.palm, B)).premultiply(turn), press).multiply(this.rest);
    now.joints.forEach((q, i) => q.copy(this.hook[i]!).slerp(this.flat[i]!, press));
    // On its way the hand comes up from below the picture and goes over the edge from above.
    if (hands < 1) {
      const e = hands * hands * (3 - 2 * hands);
      A.set(AWAY[0] * k, AWAY[1], AWAY[2]).applyMatrix4(view);
      now.wrist.lerpVectors(A, B.copy(now.wrist), e);
      now.wrist.y += 0.07 * Math.sin(Math.PI * e);
      QV.setFromRotationMatrix(M.extractRotation(view));
      Q.copy(basis(A.set(-0.25 * k, 0.35, -1), B.set(-0.5 * k, -1, 0))).premultiply(QV).multiply(this.rest);
      now.hand.slerp(Q, 1 - e);
      now.joints.forEach((q, i) => q.slerp(this.open.joints[i]!, 1 - e));
    }
    this.shoulder.set(SHOULDER[0] * k, SHOULDER[1] - DROP * hands * press, SHOULDER[2]).applyMatrix4(view);
    const far = A.subVectors(now.wrist, this.shoulder).length();
    const most = this.length * STRETCH + FORWARD;
    if (far > most) now.wrist.copy(this.shoulder).addScaledVector(A, most / far);
    this.pose.solve(now, this.shoulder, mix(10, p.high ? 42 : 28));
  }
}

/** Both arms in the axes of the climb: origin on the front edge of the wall, x to the right, z back along the way. */
export class LedgeArms {
  readonly arms: Readonly<Record<Side, LedgeArm>>;
  /** From those axes to the world. */
  readonly matrix = new THREE.Matrix4();
  private readonly back = new THREE.Matrix4();
  private readonly local = new THREE.Matrix4();
  private readonly edge = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly into = new THREE.Vector3();

  constructor(rigs: Readonly<Record<Side, ArmRig>>) {
    this.arms = { L: new LedgeArm(rigs.L), R: new LedgeArm(rigs.R) };
  }

  /** eye: matrix of the camera in the world. A vault only uses the left arm, the right one keeps the weapon. */
  solve(p: Climb, hands: number, eye: THREE.Matrix4): void {
    const yaw = Math.atan2(-p.dx, -p.dz);
    this.matrix.compose(A.set(p.x + p.dx * p.face, p.top, p.z + p.dz * p.face), Q.setFromAxisAngle(UP, yaw), ONE);
    this.back.copy(this.matrix).invert();
    this.local.multiplyMatrices(this.back, eye);
    this.edge.set(0, 0, 0);
    this.right.set(p.nz, 0, -p.nx).transformDirection(this.back);
    this.into.set(-p.nx, 0, -p.nz).transformDirection(this.back);
    const above = this.local.elements[13]!;
    const press = THREE.MathUtils.smoothstep(above, -0.08, 0.3);
    this.arms.L.solve(p, press, hands, this.edge, this.right, this.into, this.local);
    if (p.high) this.arms.R.solve(p, press, hands, this.edge, this.right, this.into, this.local);
  }
}
const UP = new THREE.Vector3(0, 1, 0);
const ONE = new THREE.Vector3(1, 1, 1);
const A = new THREE.Vector3();
const B = new THREE.Vector3();
const Q = new THREE.Quaternion();
const QV = new THREE.Quaternion();
const M = new THREE.Matrix4();
