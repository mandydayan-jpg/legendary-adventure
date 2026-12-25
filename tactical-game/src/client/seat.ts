import * as THREE from 'three';
import { DT, eyeHeight } from '../shared/core.ts';
import type { Drive } from '../shared/drive.ts';
import { lampsOn, speedOf, yawOf } from '../shared/drive.ts';
import type { Fighter, Game, GroundKind } from '../shared/game.ts';
import { clamp, lerp } from '../shared/math.ts';
import { STAGE } from '../shared/vehicles.ts';
import type { Armoury } from './render/armoury.ts';
import type { Loader } from './render/assets.ts';
import type { Car, Cars } from './render/cars.ts';
import type { Cockpit } from './render/cockpit.ts';
import { Cabins } from './render/cockpit.ts';
import { plan } from './render/dials.ts';
import type { BodySet } from './render/driver.ts';
import { Driver, driverEye, loadBody } from './render/driver.ts';
import type { Engine } from './render/engine.ts';
import { OuterArm } from './render/handles.ts';
import type { OwnArms } from './render/own.ts';
import { FULL_LOCK } from './render/steering.ts';
import type { Look, Phase } from './ride.ts';
import { doorAt, eyeAt, FIRST, HANDS, LAST, leanAt, lookAt, seatAt, wayAt } from './ride.ts';

const RAD = Math.PI / 180;
/** How far a sitting driver can look round. */
const LOOK = { side: 150 * RAD, up: 55 * RAD, down: -72 * RAD };
/** How far the player can turn the view away from where the head turns on its way in or out. */
const ASIDE = { side: 38 * RAD, up: 24 * RAD, down: -22 * RAD };
/** Closest thing that is drawn, metres: the edge of the roof passes right beside the face, from the seat everything is an arm away. */
const NEAR = { way: 0.035, seat: 0.09 } as const;
/** With the wheel turned all the way one hand is near its lowest point. The head goes down with it, so both hands stay in the picture. */
const DIP = -9 * RAD;
/** How much a surface shakes whoever drives over it. */
const ROUGH: Readonly<Record<GroundKind, number>> = { ASPHALT: 0.25, CONCRETE: 0.3, TILE: 0.35, SAND: 0.7, DIRT: 1, GRAVEL: 1.25 };
/** Kilometres on the clock of a vehicle that has seen some years. */
const total = (id: number): number => 41200 + ((id * 7919) % 88) * 1310;

/** What the player sees of a ride: the way in, the view from the seat with everything that moves there, and the way out. What happens is decided by the rules alone (Fighter.ride). */
export class Seat {
  /** What this picture shows. */
  phase: Phase = 'walk';
  /** Seconds in this phase. */
  t = 0;
  car: Car | null = null;
  cab: Cockpit | null = null;
  /** Why the last cabin could not be loaded. */
  problem = '';
  /** Arms that stand in the world, once they are loaded: the left one opens the door from outside. */
  own: OwnArms | null = null;
  private outer: OuterArm | null = null;
  private driver: Driver | null = null;
  private readonly e: Engine;
  private readonly g: Game;
  private readonly me: Fighter;
  private readonly cars: Cars;
  private readonly cabins: Cabins;
  private readonly load: Loader;
  private readonly store: Armoury;
  /** Turned by the player: against north on foot, against the vehicle in the seat, against the turn of the head on the way between them. */
  private readonly look: { yaw: number; pitch: number };
  private body: Promise<BodySet> | null = null;
  private busy = false;

  private was: { phase: Phase; t: number } = { phase: 'walk', t: 0 };
  /** View at the beginning and at the end of the way, in the axes of the vehicle. */
  private readonly from: Look = { yaw: 0, pitch: 0, roll: 0 };
  private readonly to: Look = { yaw: 0, pitch: 0, roll: 0 };
  /** Eye of the driver when he began to get out, in the axes of the vehicle. */
  private readonly inside = new THREE.Vector3();
  /** The rest of the last steps on foot: runs out softly beside the door. World. */
  private readonly slip = new Spring(12);
  /** The head gives way to pushes: its place and its tilt (x up, z to the left) in the axes of the vehicle. */
  private readonly head = new Spring(13);
  private readonly tilt = new Spring(11);
  private readonly speed = new THREE.Vector3();
  private readonly push = new THREE.Vector3();
  private rough = 0;
  private time = 0;
  private dome = 0;

  constructor(e: Engine, g: Game, me: Fighter, look: { yaw: number; pitch: number }, cars: Cars, load: Loader, store: Armoury) {
    this.e = e;
    this.g = g;
    this.me = me;
    this.look = look;
    this.cars = cars;
    this.store = store;
    this.cabins = new Cabins(e, load, plan(g.v, 1024, 150), 150);
    this.load = load;
  }

  /** The vehicle the player sits in or is getting into. */
  get drive(): Drive | null {
    const { ride } = this.me;
    return ride && this.g.v.fleet.list[ride.vehicle]!;
  }
  /** The cabin of this vehicle is there, its door can be opened. */
  ready(id: number): boolean {
    return this.car !== null && this.car === this.cars.list[id];
  }
  /** The full cabin takes the place of the simple one in the vehicle the player walks up to. */
  async prepare(id: number): Promise<void> {
    const car = this.cars.list[id]!;
    if (this.busy || this.car === car || this.me.ride) return;
    this.busy = true;
    this.problem = '';
    try {
      this.body ??= loadBody(this.e, this.load);
      const [arms, body] = await Promise.all([this.store.arms(), this.body]);
      const cab = await this.cabins.build(car);
      const driver = new Driver(this.e, cab, arms, body);
      cab.visible = driver.visible = false;
      await this.e.build(cab.group);
      if (this.me.ride) {
        // Somebody who already sits in another vehicle keeps its cabin.
        driver.dispose();
        cab.dispose();
        return;
      }
      this.drop();
      this.car = car;
      this.cab = cab;
      this.driver = driver;
      this.outer = new OuterArm(arms.rigs.L, car.model.meta.door.hinge);
      cab.visible = true;
      car.simple = false;
    } catch (err) {
      this.body = null;
      this.problem = `הקבינה לא נטענה: ${String(err)}`;
    } finally {
      this.busy = false;
    }
  }
  private drop(): void {
    if (!this.car) return;
    this.car.simple = true;
    this.car.open = 0;
    this.driver!.dispose();
    this.cab!.dispose();
    this.car = this.cab = this.driver = null;
  }

  /** Before a step of the rules. */
  keep(): void {
    const { ride } = this.me;
    this.was.phase = ride?.phase ?? 'walk';
    this.was.t = ride?.t ?? 0;
  }
  /** After a step of the rules: the view goes over from one phase to the next without a jump. */
  after(): void {
    const { me, was, e } = this;
    const d = this.drive;
    const phase = me.ride?.phase ?? 'walk';
    if (d) {
      // What the head feels: the change of speed in the axes of the vehicle.
      V.set(d.vx, d.vy, d.vz);
      A.copy(V).sub(this.speed).divideScalar(DT).applyQuaternion(Q.set(-d.at.qx, -d.at.qy, -d.at.qz, d.at.qw));
      if (was.phase === 'walk') A.set(0, 0, 0);
      this.speed.copy(V);
      this.push.lerp(A, 0.4);
      const v = Math.hypot(d.vx, d.vz);
      const under = d.wheels.reduce((a, w) => a + (w.load > 0 ? ROUGH[w.ground] : 0), 0) / 4;
      this.rough = under * Math.min(1, v / 11) + (d.engine === 'OFF' ? 0 : 0.06);
    }
    if (phase === was.phase) return;
    if (phase === 'enter' || phase === 'exit') {
      const car = d!.at;
      Q.set(-car.qx, -car.qy, -car.qz, car.qw).multiply(e.camera.quaternion);
      toLook(Q, this.from);
      if (phase === 'enter') {
        Object.assign(this.to, { yaw: 0, pitch: FIRST, roll: 0 });
        this.head.rest();
        this.tilt.rest();
        this.push.set(0, 0, 0);
        const { x, y, z } = me.ride!;
        this.slip.at.copy(e.camera.position).sub(V.set(x, y + eyeHeight(0), z));
        this.slip.v.copy(this.walked);
        this.slip.aim.set(0, 0, 0);
      } else {
        // Upright again on the ground, whatever the vehicle stands on.
        T.setFromEuler(E.set(LAST.pitch, yawOf(car) + LAST.yaw, 0, 'YXZ'));
        toLook(Q.set(-car.qx, -car.qy, -car.qz, car.qw).multiply(T), this.to);
        this.inside.copy(e.camera.position).applyMatrix4(M.copy(this.car!.group.matrixWorld).invert());
      }
      this.look.yaw = this.look.pitch = 0;
      return;
    }
    // Arrived, or back where it began: what the player sees now is where he goes on looking.
    if (was.phase === 'walk') return;
    const seen = was.phase === 'seat' ? null : was.phase === 'enter' ? (phase === 'seat' ? this.to : this.from) : phase === 'seat' ? this.from : this.to;
    if (phase === 'seat') {
      this.look.yaw += seen!.yaw;
      this.look.pitch += seen!.pitch - this.dip(d!.wheel, this.look.yaw);
    } else if (this.car && seen) {
      const car = this.car.group.matrixWorld;
      T.setFromRotationMatrix(car).multiply(Q.setFromEuler(E.set(seen.pitch + this.look.pitch, seen.yaw + this.look.yaw, seen.roll, 'YXZ')));
      const w = toLook(T, L);
      this.look.yaw = w.yaw;
      this.look.pitch = w.pitch;
    } else {
      // Thrown out or put somewhere else.
      e.camera.getWorldDirection(V);
      this.look.yaw = Math.atan2(-V.x, -V.z);
      this.look.pitch = 0;
    }
  }
  /** Speed of the player on foot in the last step, for the way to the door. */
  readonly walked = new THREE.Vector3();
  /** At once back on foot, for example when the player is put somewhere else. */
  leave(): void {
    this.phase = 'walk';
    this.was.phase = 'walk';
  }
  /** A foot on the ground, a fall into the seat, a blow: the head goes along with it. Metres per second in the axes of the vehicle. */
  jolt(x: number, y: number, z: number): void {
    this.head.v.add(V.set(x, y, z));
  }

  /** Share of the way from beside the door into the seat. */
  get share(): number {
    return seatAt(this.phase, this.t);
  }
  /** Direction of the picture in the world, for the rules. */
  heading(): { yaw: number; pitch: number } {
    this.e.camera.getWorldDirection(V);
    return { yaw: Math.atan2(-V.x, -V.z), pitch: Math.asin(clamp(V.y, -1, 1)) };
  }
  private dip(wheel: number, yaw: number): number {
    return DIP * (wheel / FULL_LOCK) ** 2 * Math.max(0, Math.cos(yaw)) ** 2;
  }

  /** The picture of this moment. The vehicles have been put in their places before. k: share of the last step that it shows, blast: how the view is shaken from outside. */
  update(dt: number, k: number, blast: Readonly<Look>): void {
    const { car, cab, driver, me, e, look, was } = this;
    const { ride } = me;
    this.phase = ride?.phase ?? 'walk';
    this.t = ride ? (was.phase === ride.phase ? lerp(was.t, ride.t, k) : ride.t) : 0;
    this.time += dt;
    if (!car || !cab || !driver) return;
    const { phase, t } = this;
    const id = this.cars.list.indexOf(car);
    const d = this.g.v.fleet.list[id]!;
    const open = doorAt(phase, t);
    car.open = open * car.model.meta.door.open * RAD;
    cab.openDoor(car.open);
    const wheel = lerp(d.wheelWas, d.wheel, k);
    cab.steer(wheel);
    this.dials(cab, d, id, open, phase);
    this.dome += ((phase === 'walk' ? 0 : open) - this.dome) * (1 - Math.exp(-dt * (open > this.dome ? 14 : 2.2)));
    cab.dome = this.dome;
    const share = seatAt(phase, t);
    driver.visible = share > 0.8;
    const body = driver.pose;
    body.lean = leanAt(phase, t);
    body.left = HANDS.left(phase, t);
    body.right = HANDS.right(phase, t);
    body.lever = HANDS.lever(phase, t);
    // With both hands on the wheel the door does not matter.
    body.open = body.left < 1 ? car.open : 0;
    body.shift.set(0, 0, 0);
    if (phase === 'walk') return;

    const cam = e.camera;
    // Pushed back when it sets off, forward under the brakes, outwards in a bend.
    const { head, tilt, push } = this;
    const soft = (v: number, most: number): number => most * Math.tanh(v / most);
    head.aim.set(soft(-push.x * 0.0044, 0.05), soft(-push.y * 0.0018, 0.03), soft(-push.z * 0.0036, 0.09));
    tilt.aim.set(soft(-push.z * 0.0021, 0.07), 0, soft(push.x * 0.0024, 0.05));
    head.step(dt);
    tilt.step(dt);
    const s = this.time;
    const shake = this.rough * share;
    if (phase === 'seat') {
      look.yaw = clamp(look.yaw, -LOOK.side, LOOK.side);
      look.pitch = clamp(look.pitch, LOOK.down, LOOK.up);
      L.yaw = look.yaw;
      L.pitch = Math.max(LOOK.down, look.pitch + this.dip(wheel, look.yaw));
      L.roll = 0;
      driverEye(cab.meta, L.yaw, L.pitch, P);
    } else {
      look.yaw = clamp(look.yaw, -ASIDE.side, ASIDE.side);
      look.pitch = clamp(look.pitch, ASIDE.down, ASIDE.up);
      lookAt(phase, t, this.from, this.to, L);
      L.yaw += look.yaw;
      L.pitch += look.pitch;
      const { x, y, z } = ride!;
      if (phase === 'enter') driverEye(cab.meta, L.yaw, L.pitch, V);
      else V.copy(this.inside);
      OUT.set(x, y + eyeHeight(0), z).applyMatrix4(M.copy(car.group.matrixWorld).invert());
      eyeAt(phase, t, OUT, V, P);
      // The body settles together with the head, so nobody sits there before he has arrived. Turns of the head do not move it.
      driverEye(cab.meta, 0, FIRST, V);
      wayAt(phase, t, OUT, V, body.shift).sub(V).clampLength(0, 0.4);
      const hold = HANDS.outer(phase, t);
      if (this.own && this.outer && hold > 0.01) this.own.show('L', this.outer.solve(car.open, hold, P, L.yaw - look.yaw, L.pitch - look.pitch).rows, car.group.matrixWorld);
    }
    P.add(head.at);
    P.y += (Math.sin(s * 71) * 0.0011 + Math.sin(s * 43 + 1) * 0.0016) * shake;
    P.x += Math.sin(s * 57 + 2) * 0.0009 * shake;
    cam.near = phase === 'seat' ? NEAR.seat : NEAR.way;
    cam.quaternion.setFromRotationMatrix(car.group.matrixWorld);
    cam.quaternion.multiply(T.setFromEuler(E.set(L.pitch + tilt.at.x + Math.sin(s * 61) * 0.0009 * shake + blast.pitch, L.yaw + blast.yaw, L.roll + tilt.at.z + blast.roll, 'YXZ')));
    cam.position.copy(P).applyMatrix4(car.group.matrixWorld);
    this.slip.step(dt);
    cam.position.addScaledVector(this.slip.at, 1 - share);
  }

  /** Instruments and warning lamps show what the engine and the vehicle really do. */
  private dials(cab: Cockpit, d: Drive, id: number, open: number, phase: Phase): void {
    const r = cab.readings;
    const on = d.engine !== 'OFF' || phase === 'seat';
    const running = d.engine === 'RUN';
    const { stage } = this.g.vehicles[id]!;
    r.hour = this.e.hour;
    r.heading = (-yawOf(d.at) * 180) / Math.PI;
    r.speed = Math.abs(speedOf(d)) * 3.6;
    r.rpm = running || d.engine === 'CRANK' ? (d.revs * 30) / Math.PI : 0;
    r.gear = d.gear < 0 ? 'R' : d.gear > 0 ? 'D' : 'P';
    r.heat = stage >= STAGE.SMOKE ? 1 : stage >= STAGE.STEAM ? 0.86 : 0.5;
    r.trip = d.trip / 1000;
    r.total = total(id) + r.trip;
    r.lamps = !on
      ? (open > 0.01 ? { door: true } : {})
      : {
          low: lampsOn(d), brake: d.hand > 0 || d.gear === 0, door: open > 0.01, heat: stage >= STAGE.STEAM,
          // Everything that hangs on the engine is reported until it runs.
          battery: !running, oil: !running, engine: !running || stage >= STAGE.STEAM,
        };
  }

  /** Call it right before the engine draws. */
  draw(dt: number): void {
    this.cab?.update(dt);
    this.driver?.update();
  }
}

/** A point that is pulled back softly and never swings over. */
class Spring {
  readonly at = new THREE.Vector3();
  readonly v = new THREE.Vector3();
  readonly aim = new THREE.Vector3();
  private readonly w: number;
  /** w: how fast it comes back, 1/s. */
  constructor(w: number) {
    this.w = w;
  }
  step(dt: number): void {
    const { at, v, aim, w } = this;
    const q = Math.exp(-w * dt);
    for (const a of ['x', 'y', 'z'] as const) {
      const x = at[a] - aim[a];
      const c = v[a] + w * x;
      at[a] = aim[a] + (x + c * dt) * q;
      v[a] = (v[a] - w * c * dt) * q;
    }
  }
  rest(): void {
    this.at.set(0, 0, 0);
    this.v.set(0, 0, 0);
    this.aim.set(0, 0, 0);
  }
}
function toLook(q: THREE.Quaternion, out: Look): Look {
  E.setFromQuaternion(q, 'YXZ');
  return Object.assign(out, { yaw: E.y, pitch: E.x, roll: E.z });
}
const L: Look = { yaw: 0, pitch: 0, roll: 0 };
const M = new THREE.Matrix4();
const P = new THREE.Vector3();
const V = new THREE.Vector3();
const A = new THREE.Vector3();
const OUT = new THREE.Vector3();
const Q = new THREE.Quaternion();
const T = new THREE.Quaternion();
const E = new THREE.Euler();
