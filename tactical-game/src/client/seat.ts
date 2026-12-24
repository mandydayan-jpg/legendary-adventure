import * as THREE from 'three';
import type { Game } from '../shared/game.ts';
import { clamp } from '../shared/math.ts';
import type { Vehicle, Village } from '../shared/village.ts';
import { turned } from '../shared/village.ts';
import { BESIDE_DOOR, SHAPES } from '../shared/vehicles.ts';
import type { Armoury } from './render/armoury.ts';
import type { Loader } from './render/assets.ts';
import type { Car } from './render/cars.ts';
import type { Cockpit } from './render/cockpit.ts';
import { Cabins } from './render/cockpit.ts';
import { plan } from './render/dials.ts';
import type { BodySet } from './render/driver.ts';
import { Driver, driverEye, loadBody } from './render/driver.ts';
import type { Engine } from './render/engine.ts';
import { FULL_LOCK } from './render/steering.ts';
import type { Phase } from './ride.ts';
import { canReach, doorAt, ENTER_SEC, EXIT_SEC, eyeAt, handsAt, seatAt, steerTo } from './ride.ts';

const RAD = Math.PI / 180;
/** Turn of the front wheels at the farthest turn of the steering wheel that is shown. */
const WHEELS = 33 * RAD;
/** How far the driver can look round, and the closest thing his camera draws. */
const LOOK = { side: 150 * RAD, up: 55 * RAD, down: -72 * RAD };
const NEAR = { seat: 0.035, walk: 0.05 };

/** The player in a vehicle: which one can be entered, the way in and out, the view from the seat and the steering. Driving is not implemented. */
export class Seat {
  phase: Phase = 'walk';
  /** Seconds in this phase. */
  t = 0;
  /** Turn of the steering wheel in radians, positive to the left. */
  wheel = 0;
  car: Car | null = null;
  cab: Cockpit | null = null;
  private driver: Driver | null = null;
  private vehicle: Vehicle | null = null;
  private readonly e: Engine;
  private readonly v: Village;
  private readonly g: Game;
  private readonly cars: readonly Car[];
  private readonly cabins: Cabins;
  private readonly load: Loader;
  private body: Promise<BodySet> | null = null;
  private readonly store: Armoury;
  private busy = false;
  /** Why the last cabin could not be loaded. */
  problem = '';
  /** In the axes of the vehicle: the player's eye outside, and the driver's eye when he began to get out. */
  private readonly outside = new THREE.Vector3();
  private readonly inside = new THREE.Vector3();
  private readonly from = new THREE.Quaternion();
  private readonly to = new THREE.Quaternion();

  constructor(e: Engine, v: Village, g: Game, cars: readonly Car[], load: Loader, store: Armoury) {
    this.e = e;
    this.v = v;
    this.g = g;
    this.cars = cars;
    this.store = store;
    this.cabins = new Cabins(e, load, plan(v, 1024, 150), 150);
    this.load = load;
  }

  /** The full cabin takes the place of the simple one in the vehicle the player walks up to. */
  async prepare(id: number): Promise<void> {
    const car = this.cars[id]!;
    if (this.busy || this.car === car) return;
    this.busy = true;
    this.problem = '';
    try {
      this.body ??= loadBody(this.e, this.load);
      const [arms, body] = await Promise.all([this.store.arms(), this.body]);
      const cab = await this.cabins.build(car);
      this.drop();
      this.car = car;
      this.cab = cab;
      this.driver = new Driver(this.e, cab, arms, body);
      this.driver.visible = false;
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

  /** Vehicle whose driver's door is in front of someone at x, z, and why it does not open. */
  door(x: number, z: number, yaw: number): { v: Vehicle; free: boolean } | null {
    for (const v of this.v.vehicles) {
      if (Math.abs(v.x - x) > 4 || Math.abs(v.z - z) > 4) continue;
      const a = v.r * Math.PI * 0.5;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      const lx = (x - v.x) * c - (z - v.z) * s;
      const lz = (x - v.x) * s + (z - v.z) * c;
      const [dx, dz] = [-Math.sin(yaw - a), -Math.cos(yaw - a)];
      if (canReach(lx, lz, dx, dz)) return { v, free: this.room(v) };
    }
    return null;
  }
  /** The door can swing open and there is a place to stand beside it. */
  private room(v: Vehicle): boolean {
    const { side } = SHAPES[v.kind];
    const q = turned([-1.8, -side - 0.04, 0.5, 1.7, -0.86, 0.1], v.x, v.y, v.z, v.r);
    const own = new Set([v.engine, ...v.body]);
    return !this.v.boxes.some((b, i) => !own.has(i) && !this.g.coll.gone[i] && b.x0 < q.x1 && b.x1 > q.x0 && b.y0 < q.y1 && b.y1 > q.y0 && b.z0 < q.z1 && b.z1 > q.z0) && this.beside(v) !== null;
  }
  /** Free place for the feet beside the driver's door, or as close to it as there is one. */
  private beside(v: Vehicle): { x: number; y: number; z: number } | null {
    for (const [x, z] of [[BESIDE_DOOR.x, BESIDE_DOOR.z], [BESIDE_DOOR.x, 0], [-1.4, 0.7], [-1.4, 1.2]] as const) {
      const q = turned([x, x, 0, 0, z, z], v.x, 0, v.z, v.r);
      const y = this.g.floor(q.x0, q.z0);
      if (Math.abs(y - v.y) < 0.5 && !this.g.coll.blocked(q.x0, y, q.z0, 0.34, 1.8)) return { x: q.x0, y, z: q.z0 };
    }
    return null;
  }

  /** The camera stands where the player's eyes are. False while the cabin is still being loaded. */
  enter(v: Vehicle): boolean {
    if (this.phase !== 'walk' || this.busy || this.car !== this.cars[v.id]) {
      void this.prepare(v.id);
      return false;
    }
    this.vehicle = v;
    this.e.camera.updateMatrixWorld();
    this.toCar(this.outside.copy(this.e.camera.position));
    this.from.copy(this.e.camera.quaternion);
    this.wheel = 0;
    this.set('enter');
    return true;
  }
  /** Returns where the player will stand, null when there is no room. eye: height of the eyes above the ground. */
  exit(eye: number): { x: number; y: number; z: number; yaw: number } | null {
    if (this.phase !== 'seat') return null;
    const p = this.beside(this.vehicle!);
    if (!p) return null;
    this.toCar(this.outside.set(p.x, p.y + eye, p.z));
    this.toCar(this.inside.copy(this.e.camera.position));
    this.from.copy(this.e.camera.quaternion);
    // Someone who gets out turns away from the seat.
    const yaw = this.vehicle!.r * Math.PI * 0.5 + 55 * RAD;
    this.to.setFromEuler(new THREE.Euler(0, yaw, 0, 'YXZ'));
    this.set('exit');
    return { ...p, yaw };
  }
  /** At once back on foot, for example when the player is put somewhere else. */
  leave(): void {
    this.set('walk');
    this.wheel = 0;
  }
  /** Share of the way from beside the door into the seat. */
  get share(): number {
    return seatAt(this.phase, this.t);
  }
  private set(p: Phase): void {
    this.phase = p;
    this.t = 0;
  }
  private toCar(p: THREE.Vector3): void {
    p.applyMatrix4(M.copy(this.car!.group.matrixWorld).invert());
  }

  /** Keeps the view of a sitting driver within what a neck can do. */
  static limit(look: { yaw: number; pitch: number }): void {
    look.yaw = clamp(look.yaw, -LOOK.side, LOOK.side);
    look.pitch = clamp(look.pitch, LOOK.down, LOOK.up);
  }

  /**
   * Moves everything by dt and puts the camera in its place while the player is not walking.
   * turn: -1 to 1, right to left. yaw, pitch: view against the axis of the vehicle. Returns the phase that has just begun, or null.
   */
  update(dt: number, turn: number, yaw: number, pitch: number): Phase | null {
    const { car, cab, driver } = this;
    if (!car || !cab || !driver) return null;
    let next: Phase | null = null;
    this.t += dt;
    if (this.phase === 'enter' && this.t >= ENTER_SEC) {
      this.set((next = 'seat'));
      yaw = 0;
      pitch = FIRST;
    } else if (this.phase === 'exit' && this.t >= EXIT_SEC) this.set((next = 'walk'));
    const { phase, t } = this;
    const door = doorAt(phase, t) * car.model.meta.door.open * RAD;
    if (door !== car.open) {
      car.open = door;
      cab.openDoor(door);
    }
    this.wheel = steerTo(this.wheel, phase === 'seat' ? turn : 0, dt, FULL_LOCK);
    cab.steer(this.wheel);
    car.steer = (this.wheel / FULL_LOCK) * WHEELS;
    const hands = handsAt(phase, t);
    driver.visible = hands > 0;
    driver.reach = hands;
    const r = cab.readings;
    r.hour = this.e.hour;
    r.heading = (-car.o.yaw * 180) / Math.PI;
    r.lamps = { brake: true, ...(door > 0.01 ? { door: true } : {}) };
    cab.dome = phase === 'walk' ? 0 : Math.max(doorAt(phase, t), 0);
    const cam = this.e.camera;
    cam.near = phase === 'walk' ? NEAR.walk : NEAR.seat;
    if (phase === 'walk') return next;

    if (phase === 'seat') pitch = Math.max(LOOK.down, pitch + DIP * (this.wheel / FULL_LOCK) ** 2 * Math.max(0, Math.cos(yaw)) ** 2);
    // From the axes of the vehicle to the world.
    driverEye(cab.meta, phase === 'seat' ? yaw : 0, phase === 'seat' ? pitch : FIRST, P);
    Q.setFromRotationMatrix(car.group.matrixWorld);
    T.setFromEuler(E.set(phase === 'seat' ? pitch : FIRST, phase === 'seat' ? yaw : 0, 0, 'YXZ'));
    Q.multiply(T);
    if (phase === 'seat') cam.quaternion.copy(Q);
    else {
      eyeAt(phase, t, this.outside, V.copy(phase === 'exit' ? this.inside : P), P);
      const k = seatAt(phase, t);
      if (phase === 'enter') cam.quaternion.slerpQuaternions(this.from, Q, k);
      else cam.quaternion.slerpQuaternions(this.to, this.from, k);
    }
    cam.position.copy(P).applyMatrix4(car.group.matrixWorld);
    return next;
  }

  /** Call it right before the engine draws. */
  draw(dt: number): void {
    this.cab?.update(dt);
    this.driver?.update();
  }
}
/** View down the road with the instruments in the lower half, radians. */
export const FIRST = -15 * RAD;
/** With the wheel turned all the way one hand is near its lowest point. The head goes down with it, so both hands stay in the picture. */
const DIP = -9 * RAD;
const M = new THREE.Matrix4();
const P = new THREE.Vector3();
const V = new THREE.Vector3();
const Q = new THREE.Quaternion();
const T = new THREE.Quaternion();
const E = new THREE.Euler();
