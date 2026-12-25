import * as THREE from 'three';
import steering from '../../../data/steering.json' with { type: 'json' };
import type { ArmPose, Side } from './arms.ts';
import type { ArmSet } from './armoury.ts';
import { gearTextures } from './armoury.ts';
import type { Loader, Pack } from './assets.ts';
import type { Cockpit } from './cockpit.ts';
import { FRONT } from './cockpit.ts';
import type { Engine } from './engine.ts';
import type { GearTextures } from './materials.ts';
import { OwnShadow } from './shadows.ts';
import type { WheelMeta } from './steering.ts';
import { WheelArms } from './steering.ts';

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
  for (let i = 0; i < verts; i++) {
    for (let j = 0; j < 3; j++) pos[i * 3 + j] = c[j]! + (s * src[i * 4 + j]!) / 32767;
    joint[i * 4 + 1] = 1;
    joint[i * 4 + 2] = 2;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(p.a.n!, 4, true));
  g.setAttribute('uv', new THREE.BufferAttribute(p.a.u!, 2, true));
  g.setAttribute('aJoint', new THREE.BufferAttribute(joint, 4));
  g.setAttribute('aWeight', new THREE.BufferAttribute(p.a.w!, 4, true));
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

/** Moves the shoulders of the shirt along with the upper arms: one bone that stays, one for each arm. */
export class Shoulders {
  readonly rows = new Float32Array(36);
  private readonly back: Readonly<Record<Side, THREE.Matrix4>>;
  constructor(meta: BodyMeta, wheel: WheelMeta) {
    const m = new THREE.Matrix4().set(...([...meta.arm, 0, 0, 0, 1] as Parameters<THREE.Matrix4['set']>));
    // The right side is the mirror image of the left one about the middle of the wheel.
    const flip = new THREE.Matrix4().makeScale(-1, 1, 1);
    const r = new THREE.Matrix4().makeTranslation(2 * wheel.hub[0], 0, 0).multiply(flip).multiply(m).multiply(flip);
    this.back = { L: m.clone().invert(), R: r.invert() };
    this.rows.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
  }
  /** Way of the upper arm from where the shoulder was sewn. */
  moved(side: Side, pose: ArmPose, out: THREE.Matrix4): THREE.Matrix4 {
    return out.compose(pose.t[0]!, pose.q[0]!, ONE).multiply(this.back[side]);
  }
  follow(poses: Readonly<Record<Side, { pose: ArmPose }>>): void {
    for (const [side, bone] of [['L', 1], ['R', 2]] as const) {
      const e = this.moved(side, poses[side].pose, M4).elements;
      for (let row = 0; row < 3; row++) for (let col = 0; col < 4; col++) this.rows[bone * 12 + row * 4 + col] = e[col * 4 + row]!;
    }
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

/** The driver as he sees himself: gloves and sleeves on the steering wheel, chest, shoulders, legs and boots on the seat, lit through the windows.
 * Where the arms are is worked out in steering.ts. Seen from outside there is nobody in the vehicle yet, a head and a helmet are not implemented. */
export class Driver {
  readonly arms: WheelArms;
  readonly group = new THREE.Group();
  private readonly cab: Cockpit;
  private readonly shoulders: Shoulders;
  private readonly probe = Array.from({ length: 6 }, () => new THREE.Vector3());
  private readonly side = Array.from({ length: 6 }, () => new THREE.Vector3());
  private readonly materials: THREE.Material[] = [];
  private turn = Number.NaN;
  /** 1 = both hands hold the wheel, 0 = they lie on the thighs. */
  reach = 1;

  constructor(e: Engine, cab: Cockpit, set: ArmSet, body: BodySet) {
    this.cab = cab;
    this.arms = new WheelArms(cab.axes, cab.meta, set.rigs);
    this.shoulders = new Shoulders(body.meta, cab.meta);
    const inside = cab.shade ? { cabin: cab.shade } : {};
    for (const side of ['L', 'R'] as const) {
      const rig = set.rigs[side];
      const uBone = { value: this.arms.arms[side].pose.rows };
      this.add(e, set.geometry[side], e.mats.gear(set.tex, { bones: rig.bones, mode: 'PROBE', ...inside }, { uBone, uWeave: set.weave, uProbe: { value: this.probe } }), rig.bones, uBone);
    }
    const uBone = { value: this.shoulders.rows };
    this.add(e, body.geometry, e.mats.gear(body.tex, { bones: 3, mode: 'SHARES', cloth: body.meta.mm, ...inside }, { uBone, uWeave: set.weave, uSide: { value: this.side }, uEvery: { value: steering.fill } }), 3, uBone);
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

  /** Puts the hands on the wheel as it stands now. Call it before the engine draws. */
  update(): void {
    this.light();
    const turn = this.cab.axes.wheel.rotation.z;
    if (turn === this.turn && this.arms.reach === this.reach) return;
    this.turn = turn;
    this.arms.reach = this.reach;
    this.arms.solve();
    this.shoulders.follow(this.arms.arms);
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
const R3 = new THREE.Matrix3();
const IN = Array.from({ length: 6 }, () => new THREE.Vector3());
