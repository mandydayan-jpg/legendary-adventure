import * as THREE from 'three';
import type { Kit, SightId, WeaponId } from '../../shared/arsenal.ts';
import type { ArmSet, Armoury, GunSet, OpticMeta, SetName } from './armoury.ts';
import { placePart } from './armoury.ts';
import type { Side } from './arms.ts';
import { ArmPose, Grip } from './arms.ts';
import { CHANNELS } from './city.ts';
import type { Engine } from './engine.ts';
import type { ViewUniforms } from './materials.ts';
import { Lens } from './optics.ts';
import { OwnShadow } from './shadows.ts';

const RAD = Math.PI / 180;
type V3 = readonly [number, number, number];
/** Place of the weapon in front of the eye: origin of the weapon in metres, turns in degrees (up, left, top to the left). */
interface Pose {
  p: V3;
  r: V3;
}
export interface Hold {
  set: SetName;
  parts: readonly string[];
  /** Height of the own sights above the bore and place of the eye behind the trigger. */
  line: number;
  eye: number;
  hip: Pose;
  sprint: Pose;
  /** Weight as felt: slower and wider movement. */
  heavy: number;
}
export const HOLD: Partial<Record<WeaponId, Hold>> = {
  M4: { set: 'm4', parts: ['body', 'mag', 'charge', 'bolt'], line: 0.068, eye: 0.09, hip: { p: [0.1, -0.118, -0.37], r: [0.8, 3.2, -3.5] }, sprint: { p: [0.045, -0.17, -0.34], r: [-14, 38, 16] }, heavy: 1 },
  M4_LAUNCHER: { set: 'm4', parts: ['body', 'mag', 'charge', 'bolt'], line: 0.068, eye: 0.09, hip: { p: [0.102, -0.122, -0.37], r: [0.8, 3.2, -3.5] }, sprint: { p: [0.045, -0.175, -0.34], r: [-14, 38, 16] }, heavy: 1.2 },
  NEGEV: { set: 'negev', parts: ['body', 'cover', 'mag', 'belt'], line: 0.075, eye: 0.205, hip: { p: [0.108, -0.14, -0.38], r: [0.8, 3.2, -3.5] }, sprint: { p: [0.045, -0.2, -0.34], r: [-13, 32, 14] }, heavy: 1.6 },
  MAG: { set: 'mag', parts: ['body', 'cover', 'mag', 'belt'], line: 0.086, eye: 0.202, hip: { p: [0.11, -0.15, -0.38], r: [0.8, 3, -3.5] }, sprint: { p: [0.045, -0.21, -0.34], r: [-12, 30, 13] }, heavy: 2 },
};
/** Shoulder joints seen from the weapon, when aiming and when it is held lower. The same points were used to place the hands (tools/grips.py). */
const SHOULDER: Record<'aim' | 'hip', Record<Side, V3>> = { aim: { R: [0.12, -0.09, 0.37], L: [-0.2, -0.15, 0.28] }, hip: { R: [0.085, -0.09, 0.38], L: [-0.255, -0.1, 0.28] } };
const PREFER: Record<Side, number> = { R: 20, L: 0 };
/** Optics stand on the rail, their axis lies this far above it. */
export const AXIS = 0.0415;
export const SCOPE_EYE = 0.043;
export const OPTIC_EYE = 0.19;
/** View angle for the weapon behind an optic. Together with the longer way of the eye the window keeps its size, but the housing looks flatter. */
const OPTIC_FOV = 29;
/** Vertical angles of view in degrees: weapon from the hip, weapon and world through a sight without magnification. */
export const VIEW_FOV = 52;
export const AIM_FOV = 40;

const ease = (t: number): number => t * t * (3 - 2 * t);
const toward = (v: number, to: number, rate: number, dt: number): number => v + (to - v) * (1 - Math.exp(-rate * dt));

/** Damped spring for movement that follows shots and turns. */
class Spring {
  x = 0;
  v = 0;
  private readonly k: number;
  private readonly d: number;
  constructor(hz: number, damping: number) {
    const w = hz * 2 * Math.PI;
    this.k = w * w;
    this.d = 2 * damping * w;
  }
  step(dt: number, to = 0): number {
    for (let left = dt; left > 0; left -= 1 / 240) {
      const h = Math.min(left, 1 / 240);
      this.v += (this.k * (to - this.x) - this.d * this.v) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

/** Movement of the weapon against the view: steps, breath, turns, shots. Metres and degrees. */
export interface Drift {
  x: number;
  y: number;
  z: number;
  up: number;
  left: number;
  roll: number;
}
/** How the weapon is held: a = 0 from the hip to 1 at the eye, and the shares of running, crouching and being put away. */
export interface Carry {
  a: number;
  run: number;
  crouch: number;
  stow: number;
  /** Share of being held aside in one hand, while the other one is on a wall. */
  over?: number;
  /** Height of the line of sight above the bore, place of the eye, and whether the sight has a window with a mark at infinity. */
  line: number;
  eye: number;
  window: boolean;
}
/**
 * Place of the weapon in front of the eye. Rounds go to the middle of the picture, so at the eye the weapon does not turn against the view any more:
 * it only comes back along the line of sight, rolls round it, and with a window moves a little behind the mark. Iron sights do not even move sideways.
 */
export function holdAt(m: THREE.Matrix4, h: Hold, c: Carry, d: Drift): THREE.Matrix4 {
  const { a, line, eye } = c;
  const sp = c.run * (1 - a);
  const mix = (hip: number, aim: number, run: number): number => (hip + (aim - hip) * a) * (1 - sp) + run * sp;
  const free = 1 - a;
  const loose = c.window ? 1 - 0.9 * a : free;
  // The way up to the eye is a small arc.
  const arc = Math.sin(a * Math.PI);
  const st = c.stow;
  const o = c.over ?? 0;
  const x = mix(h.hip.p[0], 0, h.sprint.p[0]) + 0.13 * o + d.x * loose;
  const y = mix(h.hip.p[1], -line, h.sprint.p[1]) - 0.012 * arc - 0.008 * c.crouch * free - 0.36 * st - 0.14 * o + d.y * loose + (c.window ? THREE.MathUtils.clamp(d.up * 0.0026, -0.003, 0.003) * a : 0);
  const z = mix(h.hip.p[2], -eye, h.sprint.p[2]) + 0.08 * st - 0.02 * o + d.z;
  const up = mix(h.hip.r[0], 0, h.sprint.r[0]) - 34 * st + 32 * o + d.up * free;
  const left = mix(h.hip.r[1], 0, h.sprint.r[1]) + 16 * st - 2 * o + d.left * free;
  const roll = mix(h.hip.r[2], 0, h.sprint.r[2]) + 5 * arc - 3 * c.crouch * free - 28 * o + d.roll;
  // Turns go round the place where the stock lies at the shoulder; through the sight round the eye.
  return place(m, [x, y, z], [up, left, roll], [0, line * a, 0.3 * free + eye * a]);
}

/** What the weapon in the hands needs to know every frame. */
export interface ViewInput {
  ads: number;
  sprint: boolean;
  crouch: boolean;
  air: boolean;
  /** Speed over ground in m/s. */
  speed: number;
  /** Turn of the view in radians per second, left and up positive. */
  turnX: number;
  turnY: number;
  suppression: number;
  /** 1 = lowered out of the picture, while the hands take another weapon or a steering wheel. */
  stow?: number;
  /** 1 = held aside in the right hand, the left one has let go. */
  over?: number;
}

interface Piece {
  /** Moves with the animation, in the space of the weapon. */
  pivot: THREE.Group;
  mesh: THREE.Mesh;
}

/** Weapon and arms in front of the eye. */
export class ViewModel {
  readonly root = new THREE.Group();
  /** Space of the weapon. */
  readonly gun = new THREE.Group();
  readonly u: ViewUniforms;
  kit: Kit | null = null;
  hold!: Hold;
  /** Set to look at single poses in the lab. */
  still = false;
  hipFov = VIEW_FOV;
  readonly arms: Partial<Record<Side, ArmPose>> = {};
  lens: Lens | null = null;
  /** Height of the line of sight above the bore and place of the eye. */
  line = 0.068;
  eye = 0.09;
  /** View angle of the weapon while aiming. */
  aimFov = AIM_FOV;
  zoom = 1;
  private readonly e: Engine;
  private readonly store: Armoury;
  private readonly pieces = new Map<string, Piece>();
  private readonly base: Partial<Record<Side, Grip>> = {};
  private readonly now: Partial<Record<Side, Grip>> = {};
  /** The left hand after it has let go of the weapon, below the picture. */
  private away!: Grip;
  private readonly own: OwnShadow | null;
  private readonly aim = new THREE.Matrix4();
  private readonly hip = new THREE.Matrix4();
  private readonly shoulder: Record<Side, [THREE.Vector3, THREE.Vector3]> = { R: [new THREE.Vector3(), new THREE.Vector3()], L: [new THREE.Vector3(), new THREE.Vector3()] };
  private readonly probe = new Float32Array(CHANNELS * 6);
  private readonly proj = new THREE.PerspectiveCamera(VIEW_FOV, 1, 0.012, 6);
  private readonly m = new THREE.Matrix4();
  private readonly v = new THREE.Vector3();
  private readonly inv = new THREE.Matrix4();
  private readonly spring = { back: new Spring(7.5, 0.62), up: new Spring(6, 0.55), side: new Spring(6.5, 0.5), roll: new Spring(6, 0.45), lagX: new Spring(3.2, 0.8), lagY: new Spring(3.2, 0.8), drop: new Spring(3, 0.6) };
  private sprint = 0;
  private crouch = 0;
  private walk = 0;
  private pace = 0;
  private time = 0;
  private shots = 0;
  private lit = false;
  private readonly drift: Drift = { x: 0, y: 0, z: 0, up: 0, left: 0, roll: 0 };

  constructor(e: Engine, store: Armoury) {
    this.e = e;
    this.store = store;
    this.own = e.q.tier > 0 ? new OwnShadow(e.q.tier === 2 ? 2048 : 1024, 0.62) : null;
    this.u = {
      uVp: { value: new THREE.Matrix4() }, uCut: { value: new THREE.Vector4() }, uRes: { value: new THREE.Vector2(1, 1) }, uProbe: { value: Array.from({ length: 6 }, () => new THREE.Vector3(1, 0.4, 0)) },
      uOwnS: { value: this.own?.texture ?? null }, uOwnM: { value: this.own?.matrix ?? new THREE.Matrix4() }, uOwnP: { value: new THREE.Vector3(this.own?.texel ?? 0, 1 / (this.own?.size ?? 1), 0.9) },
    };
    this.root.matrixAutoUpdate = false;
    this.gun.matrixAutoUpdate = false;
    this.root.add(this.gun);
    e.scene.add(this.root);
    if (this.own) e.before.push((r) => this.lit && this.root.visible && this.own!.draw(r, this.gun, e.sky.state.dir));
  }

  private add(set: GunSet, part: string, at: V3 = [0, 0, 0], pivot: V3 = [0, 0, 0]): Piece {
    const g = new THREE.Group();
    g.position.set(...pivot);
    const mat = this.e.mats.gear(set.tex, { view: this.u });
    const mesh = new THREE.Mesh(set.geometry[part], mat);
    placePart(mesh, set.parts[part]!);
    mesh.matrix.elements[12]! += at[0] - pivot[0];
    mesh.matrix.elements[13]! += at[1] - pivot[1];
    mesh.matrix.elements[14]! += at[2] - pivot[2];
    mesh.renderOrder = -100;
    mesh.frustumCulled = false;
    mesh.layers.set(1);
    g.add(mesh);
    if (this.own) {
      const s = new THREE.Mesh(mesh.geometry, this.e.mats.gearDepth());
      s.matrixAutoUpdate = false;
      s.matrix.copy(mesh.matrix);
      s.frustumCulled = false;
      s.layers.set(OwnShadow.LAYER);
      g.add(s);
    }
    this.gun.add(g);
    const p = { pivot: g, mesh };
    this.pieces.set(part, p);
    return p;
  }

  piece(name: string): Piece | undefined {
    return this.pieces.get(name);
  }

  private clear(): void {
    this.gun.clear();
    this.pieces.clear();
    this.lens?.dispose();
    this.lens = null;
  }

  /** Takes another weapon or sight into the hands. */
  async equip(kit: Kit): Promise<void> {
    const hold = HOLD[kit.weapon];
    if (!hold) throw new Error(`${kit.weapon} is not carried by the blue side`);
    const own = kit.sight === 'BUILT_IN' || kit.sight === 'IRON';
    const [set, arms, optics, launcher] = await Promise.all([this.store.set(hold.set), this.store.arms(), own ? null : this.store.set('optics'), kit.launcher ? this.store.set('launcher') : null]);
    this.clear();
    this.kit = kit;
    this.hold = hold;
    for (const p of hold.parts) this.add(set, p, [0, 0, 0], p === 'cover' ? (set.meta.cover as V3) : [0, 0, 0]);
    if (kit.sight === 'IRON') this.add(set, 'iron');
    this.line = hold.line;
    this.eye = hold.eye;
    this.zoom = 1;
    this.aimFov = AIM_FOV;
    if (optics) {
      const [railY, railZ] = set.meta.rail as [number, number];
      this.add(optics, kit.sight, [0, railY, railZ]);
      const o = optics.meta[kit.sight] as OpticMeta;
      this.line = railY + AXIS;
      this.zoom = kit.sight === 'TRIJICON' ? 4 : 1;
      this.eye = this.zoom > 1 ? railZ + o.back + SCOPE_EYE : OPTIC_EYE;
      this.aimFov = this.zoom > 1 ? AIM_FOV : OPTIC_FOV;
      this.lens = new Lens(this.e, kit.sight as SightId, kit.weapon, o, new THREE.Vector3(0, this.line, railZ), this.u);
      this.gun.add(this.lens.mesh);
    }
    if (launcher) {
      const m = launcher.meta as { hinge: V3 };
      this.add(launcher, 'frame');
      this.add(launcher, 'tube');
      this.add(launcher, 'leaf');
      this.add(launcher, 'ladder', m.hinge, m.hinge);
    }
    this.addArms(arms, kit.weapon);
    this.setPoses();
  }

  private addArms(a: ArmSet, weapon: WeaponId): void {
    for (const side of ['R', 'L'] as const) {
      const rig = a.rigs[side];
      const pose = (this.arms[side] ??= new ArmPose(rig));
      this.base[side] = rig.grip(weapon === 'M4_LAUNCHER' && side === 'R' ? 'M4' : weapon);
      this.now[side] = new Grip(rig.bones);
      if (side === 'L') {
        this.away = new Grip(rig.bones);
        this.away.hand.copy(this.base.L!.hand);
        this.away.wrist.copy(this.base.L!.wrist).add(this.v.set(-0.14, -0.4, 0.2));
      }
      const bone = { value: pose.rows };
      const mesh = new THREE.Mesh(a.geometry[side], this.e.mats.gear(a.tex, { view: this.u, bones: rig.bones }, { uBone: bone, uWeave: a.weave }));
      mesh.frustumCulled = false;
      mesh.renderOrder = -101;
      mesh.layers.set(1);
      mesh.matrixAutoUpdate = false;
      this.gun.add(mesh);
      if (this.own) {
        const s = new THREE.Mesh(a.geometry[side], this.e.mats.gearDepth(rig.bones, { uBone: bone }));
        s.frustumCulled = false;
        s.layers.set(OwnShadow.LAYER);
        s.matrixAutoUpdate = false;
        this.gun.add(s);
      }
    }
  }

  /** Takes over changed poses of the weapon. */
  setPoses(): void {
    place(this.aim, [0, -this.line, -this.eye], [0, 0, 0]);
    place(this.hip, this.hold.hip.p, this.hold.hip.r);
    for (const s of ['R', 'L'] as const) {
      this.shoulder[s][0].set(...SHOULDER.hip[s]).applyMatrix4(this.hip);
      this.shoulder[s][1].set(...SHOULDER.aim[s]).applyMatrix4(this.aim);
    }
  }

  /** One round has left the barrel. */
  shot(strength: number, ads: number): void {
    const s = this.spring;
    const n = this.shots++;
    const a = 1 - 0.72 * ads;
    const w = (Math.sin(n * 7.13) + Math.sin(n * 3.1)) * 0.5;
    s.back.v += 0.55 * strength;
    s.up.v += 26 * strength;
    s.side.v += w * 16 * strength;
    s.roll.v += (w * 0.6 + 0.4) * 46 * strength * a;
  }

  landed(hard: boolean): void {
    this.spring.drop.v -= hard ? 0.85 : 0.4;
  }

  /** Call after the camera is in place and before the engine draws. */
  update(dt: number, i: ViewInput): void {
    if (!this.kit) return;
    const { spring: s, e } = this;
    this.time += dt;
    const h = this.hold;
    const a = ease(i.ads);
    this.sprint = toward(this.sprint, i.sprint ? 1 : 0, 9 / h.heavy, dt);
    this.crouch = toward(this.crouch, i.crouch ? 1 : 0, 8, dt);
    this.pace = toward(this.pace, i.air ? 0 : Math.min(1.5, i.speed / 4.2), 8, dt);
    this.walk += dt * (i.sprint ? 9.6 : 5.2 + i.speed * 0.95);
    const run = ease(this.sprint);
    const d = this.drift;
    if (this.still) d.x = d.y = d.z = d.up = d.left = d.roll = 0;
    else {
      // Steps, breath and the weapon that comes behind the view. holdAt decides how much of it is left at the eye.
      const sp = run * (1 - a);
      const w = this.walk;
      const p = this.pace * (1 + 0.9 * sp);
      const t = this.time;
      const b = 0.55 + i.suppression * 0.012;
      const lag = 1 / Math.sqrt(h.heavy);
      const lx = s.lagX.step(dt, THREE.MathUtils.clamp(-i.turnX * 0.9, -4.5, 4.5) * lag);
      const ly = s.lagY.step(dt, THREE.MathUtils.clamp(-i.turnY * 0.9, -3.5, 3.5) * lag);
      d.x = Math.sin(w) * 0.0085 * p + lx * 0.0013;
      d.y = (Math.abs(Math.cos(w)) - 0.6) * 0.0105 * p + Math.sin(t * 1.7) * 0.0016 * b - ly * 0.0011 + s.drop.step(dt);
      d.z = s.back.step(dt);
      d.up = Math.cos(w * 2) * 0.55 * p + Math.sin(t * 1.7 + 0.9) * 0.28 * b + Math.sin(t * 0.63) * 0.16 * b + ly + s.up.step(dt);
      d.left = Math.sin(w + 0.6) * 1.1 * p * (1 + sp * 2.2) + Math.sin(t * 1.13) * 0.24 * b + lx + s.side.step(dt);
      d.roll = (Math.sin(w) * 1.5 * p + lx * 0.7) * (1 - 0.88 * a) + s.roll.step(dt);
    }
    const over = ease(i.over ?? 0);
    holdAt(this.m, h, { a, run, crouch: this.crouch, stow: ease(i.stow ?? 0), over, line: this.line, eye: this.eye, window: this.lens !== null }, d);
    this.gun.matrix.copy(this.m);
    const cam = e.camera;
    cam.updateMatrixWorld();
    this.root.matrix.copy(cam.matrixWorld);
    this.root.updateMatrixWorld(true);

    // The body stays where it is, so the shoulders move against the weapon.
    this.inv.copy(this.m).invert();
    for (const side of ['R', 'L'] as const) {
      const pose = this.arms[side]!;
      const g = this.now[side]!;
      if (side === 'L' && over > 0) g.mix(this.base.L!, this.away, over, Math.min(1, over * 3));
      else g.copy(this.base[side]!);
      this.v.lerpVectors(this.shoulder[side][0], this.shoulder[side][1], a).applyMatrix4(this.inv);
      pose.solve(g, this.v, PREFER[side]);
    }

    // Camera of the weapon.
    const pc = this.proj;
    pc.fov = this.hipFov + (this.aimFov - this.hipFov) * a;
    pc.aspect = cam.aspect;
    pc.updateProjectionMatrix();
    (this.u.uVp.value as THREE.Matrix4).copy(pc.projectionMatrix);
    (this.u.uRes.value as THREE.Vector2).set(1 / e.post.width, 1 / e.post.height);
    this.lens?.update(this, a, pc);
  }

  /** Ambient light at the place of the player, eased so that it does not jump at doors. Also needed while the weapon is out of the picture. */
  light(dt: number): void {
    const c = this.e.camera.position;
    this.e.city.probe(c.x, c.y - 0.15, c.z, this.probe);
    const k = this.lit ? 1 - Math.exp(-dt * 7) : 1;
    const { uKey } = this.e.mats.shared;
    probeTo(this.probe, uKey!.value as THREE.Vector4, this.u.uProbe.value as THREE.Vector3[], k);
    this.lit = true;
  }

  /** World camera angle for the current sight. */
  fov(hip: number, ads: number): number {
    const a = ease(ads);
    if (this.zoom <= 1) return hip + (AIM_FOV - hip) * a;
    // Inside of a scope the picture fills the eyepiece, the world around it is only a blur.
    const near = AIM_FOV + (hip - AIM_FOV) * (1 - Math.min(1, a * 1.6));
    const far = this.lens?.scopeFov ?? 13;
    const k = ease(THREE.MathUtils.clamp((a - 0.62) / 0.3, 0, 1));
    return 2 * Math.atan(Math.tan((near * RAD) / 2) * (1 - k) + Math.tan((far * RAD) / 2) * k) / RAD;
  }

  /** Point of the weapon as a place in the world that is seen at the same spot of the picture. */
  worldPoint(p: V3 | THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    if (p instanceof THREE.Vector3) out.copy(p);
    else out.set(...p);
    out.applyMatrix4(this.gun.matrix);
    const k = Math.tan((this.e.camera.fov * RAD) / 2) / Math.tan((this.proj.fov * RAD) / 2);
    out.x *= k;
    out.y *= k;
    return out.applyMatrix4(this.e.camera.matrixWorld);
  }

  set visible(v: boolean) {
    this.root.visible = v;
  }
}

/** Light stored as six directions times sky, four sun bounces and lamps, to one colour weight per direction. */
export function probeTo(src: Float32Array, key: THREE.Vector4, out: THREE.Vector3[], k: number): void {
  for (let f = 0; f < 6; f++) {
    const o = f * CHANNELS;
    const sky = src[o]!;
    const sun = src[o + 1]! * key.x + src[o + 2]! * key.y + src[o + 3]! * key.z + src[o + 4]! * key.w;
    const v = out[f]!;
    v.x += (sky - v.x) * k;
    v.y += (sun - v.y) * k;
    v.z += (src[o + 5]! - v.z) * k;
  }
}

const Q = new THREE.Quaternion();
const E = new THREE.Euler(0, 0, 0, 'YXZ');
const P = new THREE.Vector3();
const ONE = new THREE.Vector3(1, 1, 1);
/** p: origin of the weapon, r: degrees up, left and top to the left, pivot: point of the weapon that stays where it is while it turns. */
function place(m: THREE.Matrix4, p: V3, r: V3, pivot: V3 = [0, 0, 0]): THREE.Matrix4 {
  Q.setFromEuler(E.set(r[0] * RAD, r[1] * RAD, r[2] * RAD));
  P.set(...pivot).applyQuaternion(Q);
  P.set(p[0] + pivot[0] - P.x, p[1] + pivot[1] - P.y, p[2] + pivot[2] - P.z);
  return m.compose(P, Q, ONE);
}
