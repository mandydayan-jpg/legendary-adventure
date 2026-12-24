import type { Bone } from 'three';
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { clamp, lerp, TAU } from '../../shared/math.ts';
import type { WeaponId } from '../../shared/units.ts';
import type { V3 } from './builder.ts';
import { B, BONE_COUNT, FOREARM, HIP_X, SHIN, SHOULDER_X, THIGH, UPPER_ARM, WEAPON_RIGS } from './rig.ts';

/** What the figure is doing right now. Speeds are relative to where it faces. */
export interface AnimInput {
  right: number;
  forward: number;
  turn: number;
  pitch: number;
  crouch: boolean;
  sprint: boolean;
  ads: boolean;
  deployed: boolean;
  /** Progress in [0, 1] while reloading, otherwise negative. */
  reload: number;
  busy: boolean;
  downed: boolean;
  dead: boolean;
  /** Eye position in model space when seen from the first person, otherwise null. */
  eye: Vector3 | null;
}

const V = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z);
const setV = (o: Vector3, a: V3): Vector3 => o.set(a[0], a[1], a[2]);
const ease = (t: number): number => t * t * (3 - 2 * t);
const step = (a: number, b: number, t: number): number => ease(clamp((t - a) / (b - a), 0, 1));
const near = (cur: number, to: number, rate: number, dt: number): number => cur + (to - cur) * (1 - Math.exp(-rate * dt));

const e1 = new Euler(0, 0, 0, 'YXZ');
const euler = (q: Quaternion, yaw: number, pitch: number, roll: number): Quaternion => q.setFromEuler(e1.set(pitch, yaw, roll, 'YXZ'));
const mB = new Matrix4();
const bx = V(0, 0, 0);
const by = V(0, 0, 0);
const bz = V(0, 0, 0);
/** Orientation of a limb bone: +Y runs back to the parent joint, +Z leans towards the hint. */
function basis(q: Quaternion, parent: Vector3, child: Vector3, back: Vector3): void {
  by.subVectors(parent, child).normalize();
  bx.crossVectors(by, back).normalize();
  bz.crossVectors(bx, by);
  q.setFromRotationMatrix(mB.makeBasis(bx, by, bz));
}
const dir = V(0, 0, 0);
const perp = V(0, 0, 0);
/** Two bone solver. Writes the middle joint and pulls the target back when it is out of reach. */
function solve(s: Vector3, t: Vector3, a: number, b: number, pole: Vector3, mid: Vector3): void {
  dir.subVectors(t, s);
  const d = dir.length() || 1e-4;
  dir.multiplyScalar(1 / d);
  const l = clamp(d, Math.abs(a - b) + 0.01, a + b - 0.002);
  if (l !== d) t.copy(s).addScaledVector(dir, l);
  const along = (a * a + l * l - b * b) / (2 * l);
  const h = Math.sqrt(Math.max(0, a * a - along * along));
  perp.copy(pole).addScaledVector(dir, -pole.dot(dir));
  if (perp.lengthSq() < 1e-6) perp.set(0, 0, 1);
  mid.copy(s).addScaledVector(dir, along).addScaledVector(perp.normalize(), h);
}

/** One set of bone positions and orientations in model space. */
class Pose {
  readonly p = Array.from({ length: BONE_COUNT }, () => V(0, 0, 0));
  readonly q = Array.from({ length: BONE_COUNT }, () => new Quaternion());
  /** Places the trunk from the hips upwards using the orientations already set. */
  trunk(): void {
    const { p, q } = this;
    p[B.SPINE]!.set(0, 0.1, 0).applyQuaternion(q[B.HIPS]!).add(p[B.HIPS]!);
    p[B.CHEST]!.set(0, 0.16, 0).applyQuaternion(q[B.SPINE]!).add(p[B.SPINE]!);
    p[B.HEAD]!.set(0, 0.28, 0).applyQuaternion(q[B.CHEST]!).add(p[B.CHEST]!);
    for (const s of [1, -1]) {
      p[s > 0 ? B.ARM_R : B.ARM_L]!.set(s * SHOULDER_X, 0.19, 0).applyQuaternion(q[B.CHEST]!).add(p[B.CHEST]!);
      p[s > 0 ? B.THIGH_R : B.THIGH_L]!.set(s * HIP_X, -0.04, 0).applyQuaternion(q[B.HIPS]!).add(p[B.HIPS]!);
    }
  }
  leg(side: 1 | -1, ankle: Vector3, pole: Vector3, yaw: number, pitch: number): void {
    const { p, q } = this;
    const [t, s, f] = side > 0 ? [B.THIGH_R, B.SHIN_R, B.FOOT_R] : [B.THIGH_L, B.SHIN_L, B.FOOT_L];
    solve(p[t]!, ankle, THIGH, SHIN, pole, p[s]!);
    p[f]!.copy(ankle);
    back.copy(pole).negate();
    basis(q[t]!, p[t]!, p[s]!, back);
    basis(q[s]!, p[s]!, p[f]!, back);
    euler(q[f]!, yaw, pitch, 0);
  }
  arm(side: 1 | -1, wrist: Vector3, pole: Vector3, hand: Quaternion): void {
    const { p, q } = this;
    const [u, f, h] = side > 0 ? [B.ARM_R, B.FORE_R, B.HAND_R] : [B.ARM_L, B.FORE_L, B.HAND_L];
    solve(p[u]!, wrist, UPPER_ARM, FOREARM, pole, p[f]!);
    p[h]!.copy(wrist);
    basis(q[u]!, p[u]!, p[f]!, pole);
    basis(q[f]!, p[f]!, p[h]!, pole);
    q[h]!.copy(hand);
  }
}
const back = V(0, 0, 0);

const foot = V(0, 0, 0);
const pole = V(0, 0, 0);
const wrist = V(0, 0, 0);
const wristL = V(0, 0, 0);
const v1 = V(0, 0, 0);
const v2 = V(0, 0, 0);
const v3 = V(0, 0, 0);
const gunP = V(0, 0, 0);
const gunQ = new Quaternion();
const q1 = new Quaternion();
const q2 = new Quaternion();
const q3 = new Quaternion();
const q4 = new Quaternion();
/** Hand orientation relative to the weapon: fingers forward, thumb up. */
const GRIP_R = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(V(1, 0, 0), V(0, 0.35, 0.937), V(0, -0.937, 0.35)));
const LY = V(-0.3, -0.38, 0.88).normalize();
const LX = V(0, 0, 0).crossVectors(LY, V(0.1, -0.92, -0.35)).normalize();
const GRIP_L = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(LX, LY, V(0, 0, 0).crossVectors(LX, LY)));

export class Animator {
  private readonly pose = new Pose();
  private readonly rest = new Pose();
  private phase = Math.random();
  private time = Math.random() * 50;
  private moving = 0;
  private run = 0;
  private crouch = 0;
  private ads = 0;
  private sprint = 0;
  private raise = 0;
  private kick = 0;
  private busy = 0;
  private bend = 0;
  private strafe = 0;
  private pitch = 0;
  private sway = V(0, 0, 0);
  private raisedFor = 0;
  private throwing = -1;
  /** 0 standing, 1 on the ground. */
  private fall = 0;
  private variant = 0;
  private readonly weapon: WeaponId;
  private readonly seed: number;
  /** Set when a foot touches the ground, so steps can be heard. */
  stepped = false;
  readonly muzzle = V(0, 0, 0);
  readonly port = V(0, 0, 0);

  constructor(weapon: WeaponId, seed: number) {
    this.weapon = weapon;
    this.seed = seed;
  }

  fired(strength = 1): void {
    this.kick = Math.min(1.4, this.kick + strength);
    this.raisedFor = 1.4;
  }
  threw(): void {
    this.throwing = 0;
  }
  /** Weapon lag in the first person view, driven by quick turns. */
  drag(dx: number, dy: number): void {
    this.sway.x = clamp(this.sway.x + dx * 0.35, -0.06, 0.06);
    this.sway.y = clamp(this.sway.y + dy * 0.35, -0.05, 0.05);
  }
  reset(): void {
    this.fall = 0;
    this.moving = this.run = this.kick = 0;
    this.raisedFor = 0;
  }

  update(dt: number, a: AnimInput): void {
    this.time += dt;
    this.stepped = false;
    const speed = Math.hypot(a.right, a.forward);
    const low = a.crouch || a.busy;
    this.moving = near(this.moving, clamp(speed / 0.7, 0, 1), 12, dt);
    this.run = near(this.run, clamp((speed - 1.6) / 4, 0, 1), 8, dt);
    this.crouch = near(this.crouch, low ? 1 : 0, 11, dt);
    this.busy = near(this.busy, a.busy ? 1 : 0, 9, dt);
    this.ads = near(this.ads, a.ads ? 1 : 0, 15, dt);
    this.sprint = near(this.sprint, a.sprint ? 1 : 0, 10, dt);
    this.raisedFor = Math.max(0, this.raisedFor - dt);
    this.raise = near(this.raise, a.ads || a.deployed || this.raisedFor > 0 || a.eye ? 1 : 0.0, a.ads ? 14 : 7, dt);
    this.kick *= Math.exp(-14 * dt);
    this.pitch = near(this.pitch, a.pitch, 22, dt);
    this.sway.multiplyScalar(Math.exp(-9 * dt));
    if (this.throwing >= 0) {
      this.throwing += dt / 0.62;
      if (this.throwing > 1) this.throwing = -1;
    }
    const lie = a.dead || a.downed;
    if (lie && this.fall === 0) this.variant = Math.floor((this.seed * 7.3 + this.time) % 3);
    this.fall = clamp(this.fall + (lie ? dt / 0.62 : -dt / 0.8), 0, 1);

    if (this.fall < 1) this.stand(dt, a, speed);
    if (this.fall > 0) {
      this.lie(a.dead);
      // Accelerates like a falling body, gets up evenly.
      const k = lie ? this.fall * this.fall : ease(this.fall);
      for (let i = 0; i < BONE_COUNT; i++) {
        this.pose.p[i]!.lerp(this.rest.p[i]!, k);
        this.pose.q[i]!.slerp(this.rest.q[i]!, k);
      }
    }
    const rig = WEAPON_RIGS[this.weapon];
    setV(this.muzzle, rig.muzzle).applyQuaternion(this.pose.q[B.GUN]!).add(this.pose.p[B.GUN]!);
    setV(this.port, rig.port).applyQuaternion(this.pose.q[B.GUN]!).add(this.pose.p[B.GUN]!);
  }

  private stand(dt: number, a: AnimInput, speed: number): void {
    const { pose, crouch, run, moving, sprint, ads } = this;
    const { p, q } = pose;
    const t = this.time;
    // ---- gait ----
    const stride = lerp(1.35, 2.75, run) * lerp(1, 0.72, crouch);
    const turning = clamp(Math.abs(a.turn) - 1, 0, 3) * (1 - moving);
    const before = this.phase;
    this.phase = (this.phase + ((speed + turning * 0.5) / stride) * dt) % 1;
    if (moving > 0.3 && Math.floor(before * 2) !== Math.floor(this.phase * 2)) this.stepped = true;
    const duty = lerp(0.62, 0.4, run);
    const reach = (stride * duty) / 2;
    const mx = speed > 0.05 ? a.right / speed : 0;
    const mz = speed > 0.05 ? -a.forward / speed : -1;
    // The pelvis turns into the direction of travel while the chest keeps facing the target.
    const heading = Math.atan2(a.right, Math.abs(a.forward) + 0.001) * (a.forward < -0.2 ? 1 : -1);
    this.strafe = near(this.strafe, speed > 0.4 ? clamp(heading, -1, 1) * 0.55 : 0, 9, dt);
    this.bend = near(this.bend, run * 0.16 + sprint * 0.16 + crouch * 0.2 + this.busy * 0.35 + ads * 0.05, 9, dt);
    const bob = -Math.cos(this.phase * TAU * 2) * lerp(0.016, 0.042, run) * moving;
    const breathe = Math.sin(t * 1.7) * 0.004;
    const kneel = crouch * (1 - moving);
    p[B.HIPS]!.set(Math.sin(this.phase * TAU) * 0.018 * moving, 0.955 - crouch * lerp(0.31, 0.4, 1 - moving) - run * 0.045 + bob, 0.02 + crouch * 0.05 + (a.eye ? 0.14 : 0));
    const blade = lerp(0.12, 0.34, this.raise) * (1 - sprint) * (1 - this.busy);
    euler(q[B.HIPS]!, this.strafe - blade * 0.7 * (1 - moving * 0.6), -this.bend * 0.45, Math.sin(this.phase * TAU) * 0.035 * moving);
    const twist = Math.sin(this.phase * TAU) * 0.13 * run;
    const up = this.pitch * (1 - sprint * 0.7);
    euler(q[B.SPINE]!, this.strafe * 0.45 - blade * 0.85 - twist * 0.4, -this.bend * 0.8 + up * 0.22, 0);
    euler(q[B.CHEST]!, -blade - twist, -this.bend * 1.05 + up * 0.42 + this.kick * 0.03 + breathe * 2, 0);
    pose.trunk();
    euler(q[B.HEAD]!, -ads * 0.05, up * 0.75 - this.bend * 0.3, -ads * 0.16 * (1 - (a.eye ? 1 : 0)));
    p[B.HEAD]!.y += breathe;

    for (const s of [1, -1] as const) {
      const f = (this.phase + (s > 0 ? 0 : 0.5)) % 1;
      let along: number;
      let lift = 0;
      let heel: number;
      if (f < duty) {
        const k = f / duty;
        along = lerp(reach, -reach, k);
        heel = -step(0.6, 1, k) * lerp(0.45, 0.85, run) + (1 - step(0, 0.18, k)) * 0.22;
      } else {
        const k = (f - duty) / (1 - duty);
        along = lerp(-reach, reach, ease(k));
        lift = Math.sin(Math.PI * k) * lerp(0.07, 0.3, run) * (1 - crouch * 0.3);
        heel = lerp(-lerp(0.45, 0.95, run), 0.22, ease(k));
      }
      // Standing: feet apart, left foot forward. Kneeling: right knee down.
      const idleX = s * lerp(0.14, 0.15, crouch) + (s > 0 ? 0.02 : 0);
      const idleZ = s > 0 ? lerp(0.13, 0.36, crouch) : lerp(-0.13, -0.3, crouch);
      const idleHeel = s > 0 ? -kneel * 0.9 : 0;
      const step01 = Math.sin(this.phase * TAU + (s > 0 ? 0 : Math.PI));
      foot.set(lerp(idleX, s * 0.09 + mx * along, moving), 0.08, lerp(idleZ, mz * along + 0.02, moving));
      const pitch = lerp(idleHeel, heel, moving);
      foot.y += lift * moving + Math.max(0, -pitch) * 0.14 + Math.max(0, step01) * turning * 0.05;
      const yaw = lerp(s > 0 ? -0.5 : 0.12, this.strafe * 0.9 - s * 0.08, moving);
      pole.set(-Math.sin(yaw) + s * (0.12 + crouch * 0.12), kneel * (s > 0 ? -0.6 : 0.2), -Math.cos(yaw));
      pose.leg(s, foot, pole, yaw, pitch);
    }

    this.hold(a);
  }

  /** Weapon transform for the current action, then both arms reach for it. */
  private hold(a: AnimInput): void {
    const { pose, raise, sprint, ads, kick, busy } = this;
    const { p, q } = pose;
    const rig = WEAPON_RIGS[this.weapon];
    const chestP = p[B.CHEST]!;
    const chestQ = q[B.CHEST]!;
    const tube = this.weapon === 'AT_LAUNCHER';
    const t = this.time;
    const mv = this.moving;
    const at = (o: Vector3, x: number, y: number, z: number): Vector3 => o.set(x, y, z).applyQuaternion(chestQ).add(chestP);

    if (a.eye) {
      // First person: everything hangs on the view axis so the sights line up with the shot.
      euler(q1, 0, a.pitch, 0);
      const bobX = Math.sin(this.phase * TAU) * 0.012 * mv * (1 - ads * 0.8);
      const bobY = -Math.abs(Math.cos(this.phase * TAU)) * 0.014 * mv * (1 - ads * 0.8) + Math.sin(t * 1.6) * 0.0025;
      v1.set(rig.sight[0], rig.sight[1], rig.sight[2]);
      v2.set(0.115 + bobX + this.sway.x, -0.175 + bobY + this.sway.y, -0.33 + kick * 0.045);
      v3.set(-v1.x + bobX * 0.3 + this.sway.x * 0.35, -v1.y + bobY * 0.3 + this.sway.y * 0.35, -v1.z - 0.2 + kick * 0.03);
      if (tube) v3.set(0.12, -0.17, -0.2);
      v2.lerp(v3, ease(ads));
      gunP.copy(v2).applyQuaternion(q1).add(a.eye);
      euler(gunQ, this.sway.x * 1.4 * (1 - ads * 0.7), a.pitch + kick * 0.035 - this.sway.y, 0);
      if (sprint > 0.01) {
        euler(q2, 0.85, a.pitch * 0.4 + 0.1, 0.25);
        gunQ.slerp(q2, sprint);
        v2.set(0.13 + bobX * 2.4, -0.24 + bobY * 2.4, -0.3).applyQuaternion(q1).add(a.eye);
        gunP.lerp(v2, sprint);
      }
    } else {
      // Shouldered.
      euler(q1, 0, this.pitch + kick * 0.055, 0);
      at(v1, tube ? 0.15 : 0.118, tube ? 0.262 : 0.17 + ads * 0.02, tube ? -0.02 : -0.115);
      setV(v2, rig.butt).applyQuaternion(q1);
      v1.sub(v2);
      v1.z += kick * 0.035;
      // Low ready: muzzle down and to the left.
      euler(q2, 0.42, -0.52 + this.pitch * 0.25, 0.12);
      at(v3, 0.15, tube ? 0.05 : -0.07, -0.25);
      if (tube) euler(q2, 0.15, 0.25, 0);
      gunQ.copy(q2).slerp(q1, raise);
      gunP.copy(v3).lerp(v1, raise);
      // Running: weapon across the chest.
      if (sprint > 0.01) {
        const swing = Math.sin(this.phase * TAU) * 0.12;
        euler(q2, 1.02 + swing, tube ? 0.5 : 0.52, 0.2);
        at(v3, 0.17 + swing * 0.2, -0.085 + Math.abs(Math.cos(this.phase * TAU)) * 0.02, -0.235);
        gunQ.slerp(q2, sprint);
        gunP.lerp(v3, sprint);
      }
    }

    // Reload: the weapon tips over while the left hand fetches a new magazine.
    let leftToGun = 1;
    const rl = a.reload;
    const magFree = rl >= 0 ? (rl > 0.16 && rl < 0.74 ? 1 : 0) : 0;
    if (rl >= 0) {
      const tip = step(0, 0.14, rl) * (1 - step(0.86, 1, rl));
      euler(q2, 0.16 * tip, 0.2 * tip, 0.42 * tip);
      gunQ.multiply(q2);
      v2.set(-0.015 * tip, -0.05 * tip, 0.02 * tip).applyQuaternion(chestQ);
      gunP.add(v2);
      leftToGun = 1 - step(0.02, 0.14, rl) * (1 - step(0.8, 0.94, rl));
    }
    if (busy > 0.01) {
      euler(q2, 0.9, -0.9, 0.3);
      at(v2, 0.06, 0.02, -0.19);
      gunQ.slerp(q2, busy);
      gunP.lerp(v2, busy);
    }
    p[B.GUN]!.copy(gunP);
    q[B.GUN]!.copy(gunQ);

    // Right hand on the grip.
    v1.set(0.004, 0.02, 0.066).applyQuaternion(gunQ);
    wrist.copy(gunP).add(v1);
    q3.copy(gunQ).multiply(GRIP_R);
    // Left hand on the handguard.
    v1.set(rig.left[0] - 0.034, rig.left[1] - 0.022, rig.left[2] + 0.055).applyQuaternion(gunQ);
    wristL.copy(gunP).add(v1);
    q4.copy(gunQ).multiply(GRIP_L);
    const magP = p[B.MAG]!;
    setV(magP, rig.mag).applyQuaternion(gunQ).add(gunP);
    q[B.MAG]!.copy(gunQ);
    if (leftToGun < 1) {
      // Path of the left hand: magazine well, pouch, back again.
      v2.set(-0.045, -0.09, 0.05).applyQuaternion(gunQ).add(magP);
      if (tube) at(v3, -0.05, 0.12, 0.2);
      else at(v3, -0.055, -0.14, -0.27);
      const down = step(0.18, 0.42, rl) * (1 - step(0.5, 0.72, rl));
      v2.lerp(v3, down);
      wristL.lerp(v2, 1 - leftToGun);
      if (magFree) {
        v1.set(0.045, 0.06, -0.05).applyQuaternion(gunQ);
        magP.copy(wristL).add(v1);
      }
    }
    if (busy > 0.01) {
      // Working with both hands on something at knee height.
      v2.set(0.1 + Math.sin(t * 7) * 0.03, 0.42 + Math.sin(t * 9) * 0.03, -0.5);
      wrist.lerp(v2, busy);
      v2.set(-0.1 + Math.cos(t * 6) * 0.03, 0.42 + Math.cos(t * 8) * 0.03, -0.52);
      wristL.lerp(v2, busy);
    }
    if (this.throwing >= 0) {
      const k = this.throwing;
      at(v2, 0.3, 0.38, 0.24);
      at(v3, 0.06, 0.34, -0.52);
      v2.lerp(v3, step(0.42, 0.66, k));
      wrist.lerp(v2, step(0, 0.34, k) * (1 - step(0.72, 1, k)));
    }
    pole.set(0.72, -0.72, 0.42).applyQuaternion(chestQ);
    if (raise > 0.5 && !a.eye) pole.y += 0.12;
    pose.arm(1, wrist, pole, q3);
    pole.set(-0.5, -0.95, 0.2).applyQuaternion(chestQ);
    pose.arm(-1, wristL, pole, q4);
  }

  /** Lying figures: wounded on the back and waving, dead in one of three attitudes. */
  private lie(dead: boolean): void {
    const pose = this.rest;
    const { p, q } = pose;
    const v = dead ? this.variant : 0;
    const prone = v === 1;
    const t = this.time;
    const m = this.seed % 2 ? 1 : -1;
    const r = v === 2 ? 0.62 * m : 0.08 * m;
    const moan = dead ? 0 : Math.sin(t * 2.1) * 0.035;
    const k = prone ? -1 : 1;
    p[B.HIPS]!.set(0, 0.125, 0);
    euler(q[B.HIPS]!, 0, k * 1.5, r);
    euler(q[B.SPINE]!, 0, k * (dead ? 1.5 : 1.36) - moan, r * 0.9);
    euler(q[B.CHEST]!, 0, k * (dead ? 1.5 : 1.22) - moan, r * 0.8);
    pose.trunk();
    euler(q[B.HEAD]!, 0, k * (dead ? 1.42 : 1.0) - moan * 2, r + (dead ? 0.55 * m : 0));
    p[B.HEAD]!.y = Math.max(p[B.HEAD]!.y, 0.1);
    foot.set(0.17, 0.07, prone ? 0.8 : -0.79);
    pole.set(0.5, prone ? -0.3 : 0.8, 0);
    pose.leg(1, foot, pole, prone ? 0.3 : -0.5, prone ? -1.4 : 0.9);
    foot.set(-0.2, 0.07, prone ? 0.62 : dead ? -0.62 : -0.46);
    pole.set(-0.6, prone ? 0.1 : 1, 0);
    pose.leg(-1, foot, pole, prone ? -0.4 : 0.4, prone ? -1.4 : dead ? 0.7 : 0.05);

    p[B.GUN]!.set(0.52 * m, 0.035, prone ? -0.55 : 0.12);
    euler(q[B.GUN]!, 0.7 * m, 0, 1.52);
    setV(v1, WEAPON_RIGS[this.weapon].mag).applyQuaternion(q[B.GUN]!);
    p[B.MAG]!.copy(p[B.GUN]!).add(v1);
    q[B.MAG]!.copy(q[B.GUN]!);
    if (dead) {
      wrist.set(0.56, 0.045, prone ? -0.72 : 0.42);
      wristL.set(-0.44, 0.045, prone ? -0.3 : 0.12);
    } else {
      wrist.set(0.32, 0.62 + Math.sin(t * 2.6) * 0.07, 0.42 + Math.cos(t * 2.6) * 0.06);
      wristL.set(-0.03, 0.27, 0.17);
    }
    pole.set(0.9, 0.05, 0.3);
    euler(q3, 0.4, prone ? -1.4 : 1.5, 0);
    pose.arm(1, wrist, pole, q3);
    pole.set(-0.9, 0.05, 0.3);
    euler(q4, -0.4, prone ? -1.4 : 1.5, 0);
    pose.arm(-1, wristL, pole, q4);
  }

  /** Writes the bone matrices. The head is dropped from the first person view. */
  write(bones: readonly Bone[], firstPerson: boolean, hideRound: boolean): void {
    for (let i = 0; i < BONE_COUNT; i++) {
      const k = (i === B.HEAD && firstPerson) || (i === B.MAG && hideRound) ? 0.0001 : 1;
      scale.set(k, k, k);
      bones[i]!.matrix.compose(this.pose.p[i]!, this.pose.q[i]!, scale);
    }
  }
  get headHeight(): number {
    return this.pose.p[B.HEAD]!.y;
  }
}
const scale = V(1, 1, 1);
