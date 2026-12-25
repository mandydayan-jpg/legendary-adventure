import * as THREE from 'three';
import steering from '../../../data/steering.json' with { type: 'json' };
import { torso as bend } from '../ride.ts';
import type { ArmPose, Side } from './arms.ts';
import type { ArmSet } from './armoury.ts';
import { gearTextures } from './armoury.ts';
import type { Loader, Pack } from './assets.ts';
import type { Cockpit } from './cockpit.ts';
import { FRONT } from './cockpit.ts';
import type { Engine } from './engine.ts';
import { HandleHand } from './handles.ts';
import type { GearTextures } from './materials.ts';
import { OwnShadow } from './shadows.ts';
import type { Start, WheelAxes, WheelMeta } from './steering.ts';
import { basis, WheelArms } from './steering.ts';

export interface BodyMeta {
  c: [number, number, number];
  s: number;
  /** Millimetres of cloth across the picture. */
  mm: number;
  verts: number;
  tris: number;
  /** Rows of the matrix that brings the resting left upper arm to where it was when the shoulders were sewn, with the wheel straight. */
  arm: number[];
}
export interface BodySet {
  geometry: THREE.BufferGeometry;
  tex: GearTextures;
  meta: BodyMeta;
}

export function bodyGeometry(p: Pack<BodyMeta>): THREE.BufferGeometry {
  const { c, s, verts } = p.meta;
  const src = p.a.p!;
  const pos = new Float32Array(verts * 3);
  const joint = new Uint8Array(verts * 4);
  const weight = new Uint8Array(p.a.w!);
  for (let i = 0; i < verts; i++) {
    for (let j = 0; j < 3; j++) pos[i * 3 + j] = c[j]! + (s * src[i * 4 + j]!) / 32767;
    joint.set([0, 1, 2, TORSO], i * 4);
    // Everything above the hips leans with the torso, the lap and the legs stay where they are. The spine bends over the height of the belly.
    const up = THREE.MathUtils.smoothstep(pos[i * 3 + 1]!, SPINE.low, SPINE.high) * THREE.MathUtils.smoothstep(pos[i * 3 + 2]!, SPINE.lap, SPINE.back);
    weight[i * 4 + 3] = Math.round(weight[i * 4]! * up);
    weight[i * 4]! -= weight[i * 4 + 3]!;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(p.a.n!, 4, true));
  g.setAttribute('uv', new THREE.BufferAttribute(p.a.u!, 2, true));
  g.setAttribute('aJoint', new THREE.BufferAttribute(joint, 4));
  g.setAttribute('aWeight', new THREE.BufferAttribute(weight, 4, true));
  const light = new THREE.InterleavedBuffer(p.a.l!, 8);
  g.setAttribute('aIn0', new THREE.InterleavedBufferAttribute(light, 4, 0, true));
  g.setAttribute('aIn1', new THREE.InterleavedBufferAttribute(light, 4, 4, true));
  g.setIndex(new THREE.BufferAttribute(p.a.i!, 1));
  return g;
}
export async function loadBody(e: Engine, load: Loader): Promise<BodySet> {
  const small = e.q.tier < 2;
  const [p, tex] = await Promise.all([load.pack<BodyMeta>('driver.bin'), gearTextures(e.r, load, 'driver', small, small ? 4 : 8)]);
  return { geometry: bodyGeometry(p), tex, meta: p.meta };
}

/** Bones of the body: legs and seat, both upper arms, everything above the hips. */
const BONES = 4;
const TORSO = 3;
/** Heights between which the spine bends, and how far in front of the belly the legs begin, metres in the axes of the vehicle. */
const SPINE = { low: 0.88, high: 1.16, lap: -0.21, back: -0.13 } as const;

/** Moves the shoulders of the shirt along with the upper arms, and the shirt with the leaning back. */
export class Shoulders {
  readonly rows = new Float32Array(BONES * 12);
  private readonly back: Readonly<Record<Side, THREE.Matrix4>>;
  constructor(meta: BodyMeta, wheel: WheelMeta) {
    const m = new THREE.Matrix4().set(...([...meta.arm, 0, 0, 0, 1] as Parameters<THREE.Matrix4['set']>));
    // The right side is the mirror image of the left one about the middle of the wheel.
    const flip = new THREE.Matrix4().makeScale(-1, 1, 1);
    const r = new THREE.Matrix4().makeTranslation(2 * wheel.hub[0], 0, 0).multiply(flip).multiply(m).multiply(flip);
    this.back = { L: m.clone().invert(), R: r.invert() };
    this.place(new THREE.Matrix4(), new THREE.Matrix4());
  }
  private put(bone: number, m: THREE.Matrix4): void {
    const e = m.elements;
    for (let row = 0; row < 3; row++) for (let col = 0; col < 4; col++) this.rows[bone * 12 + row * 4 + col] = e[col * 4 + row]!;
  }
  /** Where the lap and the torso are, against the upright driver on his seat. */
  place(seat: THREE.Matrix4, torso: THREE.Matrix4): void {
    this.put(0, seat);
    this.put(TORSO, torso);
  }
  /** Way of the upper arm from where the shoulder was sewn. */
  moved(side: Side, pose: ArmPose, out: THREE.Matrix4): THREE.Matrix4 {
    return out.compose(pose.t[0]!, pose.q[0]!, ONE).multiply(this.back[side]);
  }
  follow(poses: Readonly<Record<Side, { pose: ArmPose }>>): void {
    this.put(1, this.moved('L', poses.L.pose, M4));
    this.put(2, this.moved('R', poses.R.pose, M4));
  }
}
const ONE = new THREE.Vector3(1, 1, 1);
const M4 = new THREE.Matrix4();

/**
 * Place of the driver's camera in the axes of the vehicle. The head turns about the neck, so looking down also takes the eye forward over the chest.
 * yaw, pitch: radians, positive = to the left and up.
 */
export function driverEye(m: { look: readonly number[]; neck: readonly number[] }, yaw: number, pitch: number, out: THREE.Vector3): THREE.Vector3 {
  const { look, neck } = m;
  out.set(look[0]! - neck[0]!, look[1]! - neck[1]!, look[2]! - neck[2]!).applyEuler(TURN.set(pitch, yaw, 0, 'YXZ'));
  return out.set(out.x + neck[0]!, out.y + neck[1]!, out.z + neck[2]!);
}
const TURN = new THREE.Euler();

/** Left hand of someone who has just come in and still has it outside beside the seat: wrist from the eye, fingers and palm, in the axes of the vehicle. */
const TRAIL = { wrist: [-0.36, -0.5, -0.12], fingers: [-0.45, -0.2, -1], palm: [0.5, -0.85, 0] } as const;

/** Degrees that the elbow goes out while the hand pulls the door. */
const ELBOW = 55;

/** Arms and body of the driver between the door and the steering wheel. Nothing here draws, the tests run the same code as the game. */
export class DriverPose {
  readonly arms: WheelArms;
  /** Way of the whole body from its place on the seat, metres: he settles together with the head. */
  readonly shift = new THREE.Vector3();
  /** 1 = leans out to the open door. */
  lean = 0;
  /** Hands on the wheel, 0-1. The left one comes from the lever of the door, the right one from the thigh. */
  left = 1;
  right = 1;
  /** Left hand on the lever, 0 = still beside the seat, and how far the door is open, radians. */
  lever = 0;
  open = 0;
  readonly seat = new THREE.Matrix4();
  readonly torso = new THREE.Matrix4();
  readonly hand: HandleHand;
  private readonly trail: Start;
  private readonly from: Start = { wrist: new THREE.Vector3(), hand: new THREE.Quaternion() };

  constructor(axes: WheelAxes, meta: WheelMeta, rigs: ArmSet['rigs'], hinge: readonly [number, number]) {
    this.arms = new WheelArms(axes, meta, rigs);
    this.hand = new HandleHand(rigs.L, 'INNER', hinge);
    const { d, n } = rigs.L;
    this.trail = { wrist: new THREE.Vector3(...TRAIL.wrist).add(V.set(...meta.eye)), hand: basis(new THREE.Vector3(...TRAIL.fingers), new THREE.Vector3(...TRAIL.palm)).multiply(basis(d.clone(), n.clone()).invert()) };
  }

  solve(): void {
    const { arms, shift, lean, left, right, lever, open, seat, torso, trail, from } = this;
    seat.makeTranslation(shift);
    bend(lean, torso).premultiply(seat);
    arms.body.copy(torso);
    arms.arms.R.on = right;
    const a = arms.arms.L;
    a.on = left;
    a.from = null;
    if (left < 1) {
      from.wrist.copy(trail.wrist).applyMatrix4(torso);
      from.hand.copy(trail.hand).premultiply(Q.setFromRotationMatrix(torso));
      a.from = this.hand.solve(open, lever, from);
    }
    a.free = ELBOW * lever * (1 - left);
    arms.solve();
  }
}

/** The driver as he sees himself: gloves and sleeves on the steering wheel or on the door, chest, shoulders, legs and boots on the seat, lit through the windows.
 * Seen from outside there is nobody in the vehicle yet, a head and a helmet are not implemented. */
export class Driver {
  readonly pose: DriverPose;
  readonly group = new THREE.Group();
  private readonly cab: Cockpit;
  private readonly shoulders: Shoulders;
  private readonly probe = Array.from({ length: 6 }, () => new THREE.Vector3());
  private readonly side = Array.from({ length: 6 }, () => new THREE.Vector3());
  private readonly materials: THREE.Material[] = [];
  /** Everything the pose depends on, as it was when it was worked out the last time. */
  private readonly last = new Float64Array(9).fill(Number.NaN);

  constructor(e: Engine, cab: Cockpit, set: ArmSet, body: BodySet) {
    this.cab = cab;
    this.pose = new DriverPose(cab.axes, cab.meta, set.rigs, cab.car.model.meta.door.hinge);
    this.shoulders = new Shoulders(body.meta, cab.meta);
    const inside = cab.shade ? { cabin: cab.shade } : {};
    for (const side of ['L', 'R'] as const) {
      const rig = set.rigs[side];
      const uBone = { value: this.pose.arms.arms[side].pose.rows };
      this.add(e, set.geometry[side], e.mats.gear(set.tex, { bones: rig.bones, mode: 'PROBE', ...inside }, { uBone, uWeave: set.weave, uProbe: { value: this.probe } }), rig.bones, uBone);
    }
    const uBone = { value: this.shoulders.rows };
    this.add(e, body.geometry, e.mats.gear(body.tex, { bones: BONES, mode: 'SHARES', cloth: body.meta.mm, ...inside }, { uBone, uWeave: set.weave, uSide: { value: this.side }, uEvery: { value: steering.fill } }), BONES, uBone);
    cab.group.add(this.group);
    this.update();
  }

  private add(e: Engine, g: THREE.BufferGeometry, mat: THREE.Material, bones: number, uBone: THREE.IUniform): void {
    const mesh = new THREE.Mesh(g, mat);
    mesh.renderOrder = -95;
    mesh.layers.set(1);
    const shade = new THREE.Mesh(g, e.mats.gearDepth(bones, { uBone }));
    shade.layers.set(OwnShadow.LAYER);
    for (const m of [mesh, shade]) {
      m.frustumCulled = false;
      m.matrixAutoUpdate = false;
      this.materials.push(m.material as THREE.Material);
    }
    this.group.add(mesh);
    if (this.cab.shade) this.group.add(shade);
  }

  /** Puts body and hands where they are now. Call it before the engine draws. */
  update(): void {
    this.light();
    const { pose: p, last } = this;
    let same = true;
    [this.cab.axes.wheel.rotation.z, p.shift.x, p.shift.y, p.shift.z, p.lean, p.left, p.right, p.lever, p.open].forEach((v, i) => {
      same &&= last[i] === v;
      last[i] = v;
    });
    if (same) return;
    p.solve();
    this.shoulders.place(p.seat, p.torso);
    this.shoulders.follow(p.arms.arms);
    this.cab.touch();
  }

  /** Light that reaches the driver through the windows. */
  private light(): void {
    const { car, meta } = this.cab;
    R3.setFromMatrix4(car.group.matrixWorld);
    const m = R3.elements;
    const src = car.around;
    // Outside light on the sides of the vehicle. For the hands then through the windows and back to the sides of the world.
    for (let j = 0; j < 6; j++) {
      const o = this.side[j]!.set(0, 0, 0);
      const k = j >> 1;
      const s = j & 1 ? -1 : 1;
      for (let a = 0; a < 3; a++) {
        const w = m[k * 3 + a]! * s;
        o.addScaledVector(src[a * 2 + (w > 0 ? 0 : 1)]!, w * w);
      }
    }
    this.side[FRONT]!.add(this.cab.road);
    for (let i = 0; i < 6; i++) {
      IN[i]!.set(0, 0, 0);
      for (let j = 0; j < 6; j++) IN[i]!.addScaledVector(this.side[j]!, meta.hold[i]![j]! + steering.fill / 6);
    }
    for (let i = 0; i < 6; i++) {
      const p = this.probe[i]!.set(0, 0, 0);
      const a = i >> 1;
      const s = i & 1 ? -1 : 1;
      for (let k = 0; k < 3; k++) {
        const w = m[k * 3 + a]! * s;
        p.addScaledVector(IN[k * 2 + (w > 0 ? 0 : 1)]!, w * w);
      }
    }
  }

  set visible(v: boolean) {
    this.group.visible = v;
  }

  dispose(): void {
    this.cab.group.remove(this.group);
    for (const m of this.materials) m.dispose();
  }
}
const V = new THREE.Vector3();
const Q = new THREE.Quaternion();
const R3 = new THREE.Matrix3();
const IN = Array.from({ length: 6 }, () => new THREE.Vector3());
