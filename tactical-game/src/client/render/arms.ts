import * as THREE from 'three';
import grips from '../../../data/grips.json' with { type: 'json' };
import type { Pack } from './assets.ts';
import type { Range } from './ik.ts';
import { ArmIk } from './ik.ts';

type V3 = [number, number, number];
interface RigMeta {
  names: string[];
  parent: number[];
  /** Heads of the bones in the rest position, metres. */
  head: V3[];
  /** Hand axis, thumb side and palm of the resting left hand. */
  d: V3;
  s: V3;
  n: V3;
  upper: number;
  fore: number;
  height: number;
  end: number;
}
export interface ArmsMeta {
  lods: Record<string, { c: V3; s: number; tris: number; verts: number; glove: number; rings: number; ring: number }>;
  rig: RigMeta;
}
export type Side = 'R' | 'L';

/** A hand on a weapon: wrist and turn of the hand in the space of the weapon, turns of the finger joints about their own heads. */
export class Grip {
  readonly wrist = new THREE.Vector3();
  readonly hand = new THREE.Quaternion();
  readonly joints: THREE.Quaternion[];
  constructor(bones: number) {
    this.joints = Array.from({ length: bones }, () => new THREE.Quaternion());
  }
  copy(g: Grip): this {
    return this.mix(g, g, 0);
  }
  /** Way from one hold to another. fingers may run ahead of or behind the hand. */
  mix(a: Grip, b: Grip, t: number, fingers = t): this {
    this.wrist.lerpVectors(a.wrist, b.wrist, t);
    this.hand.slerpQuaternions(a.hand, b.hand, t);
    this.joints.forEach((q, i) => q.slerpQuaternions(a.joints[i]!, b.joints[i]!, fingers));
    return this;
  }
}

const UPPER = 0;
const FORE = 1;
const TWIST = 2;
const HAND = 3;
const FIRST_FINGER = 4;
/** Share of the turn of the hand that the skin takes over half way and near the wrist. */
const MID_SHARE = 0.4;
const TWIST_SHARE = 0.78;

/** Rest position of one arm. The right arm is the mirror image of the left one. */
export class ArmRig {
  readonly side: Side;
  readonly names: string[];
  readonly parent: number[];
  readonly head: THREE.Vector3[];
  readonly d: THREE.Vector3;
  readonly s: THREE.Vector3;
  readonly n: THREE.Vector3;
  readonly upper: number;
  readonly fore: number;
  readonly bones: number;
  readonly elbowBone: number;
  readonly midBone: number;
  private readonly upperRest: THREE.Quaternion;
  private readonly foreRest: THREE.Quaternion;
  /** upper: length of the upper arm in metres where it shall be another one than that of the body model. */
  constructor(m: RigMeta, side: Side, upper = m.upper) {
    const k = side === 'R' ? -1 : 1;
    const v = (a: V3): THREE.Vector3 => new THREE.Vector3(a[0] * k, a[1], a[2]);
    this.side = side;
    this.names = m.names;
    this.parent = m.parent;
    this.head = m.head.map(v);
    this.d = v(m.d);
    this.s = v(m.s);
    this.n = v(m.n);
    this.upper = upper;
    this.head[UPPER]!.lerpVectors(this.head[FORE]!, this.head[UPPER]!.clone(), upper / m.upper);
    this.fore = m.fore;
    this.bones = m.names.length;
    this.elbowBone = m.names.indexOf('elbow');
    this.midBone = m.names.indexOf('mid');
    const u = this.head[FORE]!.clone().sub(this.head[UPPER]!);
    const f = this.head[HAND]!.clone().sub(this.head[FORE]!);
    this.upperRest = frame(new THREE.Quaternion(), u, u, f).invert();
    this.foreRest = frame(new THREE.Quaternion(), f, u, f).invert();
  }

  grip(weapon: string): Grip {
    const src = (grips as unknown as Record<string, Partial<Record<Side, { wrist: V3; hand: number[]; bones: Record<string, number[]> }>>>)[weapon]?.[this.side];
    if (!src) throw new Error(`no ${this.side} hand for ${weapon}`);
    const g = new Grip(this.bones);
    g.wrist.fromArray(src.wrist);
    g.hand.fromArray(src.hand).normalize();
    this.names.forEach((n, i) => src.bones[n] && g.joints[i]!.fromArray(src.bones[n]).normalize());
    return g;
  }

  /** Turns that bring the resting upper arm and forearm into the posed ones. */
  turns(a: ArmIk, wrist: THREE.Vector3, upper: THREE.Quaternion, fore: THREE.Quaternion): void {
    U.set(a.ex - a.sx, a.ey - a.sy, a.ez - a.sz);
    F.set(wrist.x - a.ex, wrist.y - a.ey, wrist.z - a.ez);
    frame(upper, U, U, F).multiply(this.upperRest);
    frame(fore, F, U, F).multiply(this.foreRest);
  }
}

const U = new THREE.Vector3();
const F = new THREE.Vector3();
const V = new THREE.Vector3();
const X = new THREE.Vector3();
const Y = new THREE.Vector3();
const Z = new THREE.Vector3();
const M = new THREE.Matrix4();
/** Turn with x along the bone and y along the axis of the elbow. */
function frame(q: THREE.Quaternion, along: THREE.Vector3, upper: THREE.Vector3, fore: THREE.Vector3): THREE.Quaternion {
  X.copy(along).normalize();
  Y.crossVectors(upper, fore);
  if (Y.lengthSq() < 1e-12) Y.set(1, 0, 0).addScaledVector(X, -X.x);
  Y.normalize();
  return q.setFromRotationMatrix(M.makeBasis(X, Y, Z.crossVectors(X, Y)));
}

const ONE = new THREE.Vector3(1, 1, 1);
/** Skinning matrices of one arm, three rows per bone, from the rest position to the space of the weapon. */
export class ArmPose {
  readonly rig: ArmRig;
  readonly ik = new ArmIk();
  readonly rows: Float32Array;
  /** Turn and shift of every bone, x' = q x + t. */
  readonly q: THREE.Quaternion[];
  readonly t: THREE.Vector3[];
  private readonly d = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly n = new THREE.Vector3();
  private readonly v = new THREE.Vector3();
  private readonly w = new THREE.Vector3();
  private readonly r = new THREE.Quaternion();
  constructor(rig: ArmRig) {
    this.rig = rig;
    this.rows = new Float32Array(rig.bones * 12);
    this.q = Array.from({ length: rig.bones }, () => new THREE.Quaternion());
    this.t = Array.from({ length: rig.bones }, () => new THREE.Vector3());
  }

  /** shoulder: in the space of the weapon. The hand stays exactly on its grip, only the elbow is free. */
  solve(g: Grip, shoulder: THREE.Vector3, prefer: number, swing?: Range, reach?: number): this {
    const { rig, ik, q, t } = this;
    this.d.copy(rig.d).applyQuaternion(g.hand);
    this.s.copy(rig.s).applyQuaternion(g.hand);
    this.n.copy(rig.n).applyQuaternion(g.hand);
    ik.solve(shoulder, g.wrist, this.d, this.s, this.n, rig.upper, rig.fore, rig.side === 'L', prefer, swing, reach);
    rig.turns(ik, g.wrist, q[UPPER]!, q[FORE]!);
    const E = this.w.set(ik.ex, ik.ey, ik.ez);
    const E0 = rig.head[FORE]!;
    this.about(UPPER, this.v.set(ik.sx, ik.sy, ik.sz), rig.head[UPPER]!);
    this.about(FORE, E, E0);
    q[rig.elbowBone]!.slerpQuaternions(q[UPPER]!, q[FORE]!, 0.5);
    this.about(rig.elbowBone, E, E0);
    q[HAND]!.copy(g.hand);
    this.about(HAND, g.wrist, rig.head[HAND]!);
    // The turn of the hand about the forearm is spread over the cloth.
    F.set(g.wrist.x - ik.ex, g.wrist.y - ik.ey, g.wrist.z - ik.ez).normalize();
    this.r.copy(q[FORE]!).invert().premultiply(g.hand);
    let turn = 2 * Math.atan2(this.r.x * F.x + this.r.y * F.y + this.r.z * F.z, this.r.w);
    if (turn > Math.PI) turn -= 2 * Math.PI;
    else if (turn < -Math.PI) turn += 2 * Math.PI;
    for (const [b, k] of [[TWIST, TWIST_SHARE], [rig.midBone, MID_SHARE]] as const) {
      q[b]!.setFromAxisAngle(F, turn * k).multiply(q[FORE]!);
      this.about(b, E, E0);
    }
    for (let i = FIRST_FINGER; i < rig.elbowBone; i++) {
      const p = rig.parent[i]!;
      const h = rig.head[i]!;
      const r = g.joints[i]!;
      q[i]!.multiplyQuaternions(q[p]!, r);
      this.v.copy(h).applyQuaternion(r).negate().add(h).applyQuaternion(q[p]!);
      t[i]!.addVectors(t[p]!, this.v);
    }
    for (let i = 0; i < rig.bones; i++) {
      const e = M.compose(t[i]!, q[i]!, ONE).elements;
      for (let row = 0; row < 3; row++) for (let col = 0; col < 4; col++) this.rows[i * 12 + row * 4 + col] = e[col * 4 + row]!;
    }
    return this;
  }

  /** Point of the resting arm that lies at `rest` comes to `at`. */
  private about(b: number, at: THREE.Vector3, rest: THREE.Vector3): void {
    this.t[b]!.copy(rest).applyQuaternion(this.q[b]!).negate().add(at);
  }
}

/** Upper arm of the model that belongs to the elbow and keeps its shape, metres. */
const BEND_ZONE = 0.03;
/** Mesh of one arm in metres. The right one is mirrored here, with its triangles turned round. upper: as in ArmRig, the cloth above the elbow is drawn out with the bone. */
export function armGeometry(p: Pack<ArmsMeta>, lod: 0 | 1, side: Side, upper = p.meta.rig.upper): THREE.BufferGeometry {
  const { c, s, verts } = p.meta.lods[lod]!;
  const k = side === 'R' ? -1 : 1;
  const src = p.a[`${lod}_p`]!;
  const nor = p.a[`${lod}_n`]!;
  const pos = new Float32Array(verts * 3);
  const n = new Int8Array(verts * 4);
  for (let i = 0; i < verts; i++) {
    for (let j = 0; j < 3; j++) {
      const m = j === 0 ? k : 1;
      pos[i * 3 + j] = (c[j]! + (s * src[i * 4 + j]!) / 32767) * m;
      n[i * 4 + j] = nor[i * 4 + j]! * m;
    }
  }
  const { rig } = p.meta;
  if (upper !== rig.upper) {
    const E = V.set(rig.head[FORE]![0] * k, rig.head[FORE]![1], rig.head[FORE]![2]);
    const a = X.set(rig.head[UPPER]![0] * k, rig.head[UPPER]![1], rig.head[UPPER]![2]).sub(E).normalize();
    const more = (upper - rig.upper) / (rig.upper - BEND_ZONE);
    for (let i = 0; i < verts; i++) {
      const s = (pos[i * 3]! - E.x) * a.x + (pos[i * 3 + 1]! - E.y) * a.y + (pos[i * 3 + 2]! - E.z) * a.z - BEND_ZONE;
      if (s <= 0) continue;
      pos[i * 3]! += a.x * s * more;
      pos[i * 3 + 1]! += a.y * s * more;
      pos[i * 3 + 2]! += a.z * s * more;
    }
  }
  const idx = new Uint16Array(p.a[`${lod}_i`]!);
  if (k < 0) {
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i + 1]!;
      idx[i + 1] = idx[i + 2]!;
      idx[i + 2] = a;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(n, 4, true));
  g.setAttribute('uv', new THREE.BufferAttribute(p.a[`${lod}_u`]!, 2, true));
  g.setAttribute('aJoint', new THREE.Uint8BufferAttribute(p.a[`${lod}_j`]!, 4));
  g.setAttribute('aWeight', new THREE.BufferAttribute(p.a[`${lod}_w`]!, 4, true));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}
