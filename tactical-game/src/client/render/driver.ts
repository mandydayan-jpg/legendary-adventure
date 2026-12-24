import * as THREE from 'three';
import steering from '../../../data/steering.json' with { type: 'json' };
import type { ArmSet } from './armoury.ts';
import type { Cockpit } from './cockpit.ts';
import type { Engine } from './engine.ts';
import { OwnShadow } from './shadows.ts';
import { WheelArms } from './steering.ts';

/** Arms of the driver as they are drawn: gloves and sleeves on the steering wheel, lit through the windows. Where they are is worked out in steering.ts. */
export class DriverArms {
  readonly body: WheelArms;
  readonly group = new THREE.Group();
  private readonly cab: Cockpit;
  private readonly probe = Array.from({ length: 6 }, () => new THREE.Vector3());
  private readonly materials: THREE.Material[] = [];
  private turn = Number.NaN;

  constructor(e: Engine, cab: Cockpit, set: ArmSet) {
    this.cab = cab;
    this.body = new WheelArms(cab.axes, cab.meta, set.rigs);
    for (const side of ['L', 'R'] as const) {
      const rig = set.rigs[side];
      const bone = { value: this.body.arms[side].pose.rows };
      const mat = e.mats.gear(set.tex, { bones: rig.bones, mode: 'PROBE', ...(cab.shade ? { cabin: cab.shade } : {}) }, { uBone: bone, uWeave: set.weave, uProbe: { value: this.probe } });
      const mesh = new THREE.Mesh(set.geometry[side], mat);
      mesh.renderOrder = -95;
      mesh.layers.set(1);
      const shade = new THREE.Mesh(set.geometry[side], e.mats.gearDepth(rig.bones, { uBone: bone }));
      shade.layers.set(OwnShadow.LAYER);
      for (const m of [mesh, shade]) {
        m.frustumCulled = false;
        m.matrixAutoUpdate = false;
        this.materials.push(m.material as THREE.Material);
      }
      this.group.add(mesh);
      if (cab.shade) this.group.add(shade);
    }
    cab.group.add(this.group);
    this.update();
  }

  /** Puts the hands on the wheel as it stands now. Call it before the engine draws. */
  update(): void {
    this.light();
    const turn = this.cab.axes.wheel.rotation.z;
    if (turn === this.turn) return;
    this.turn = turn;
    this.body.solve();
    this.cab.touch();
  }

  /** Light that reaches the hands through the windows, from the six sides of the world. */
  private light(): void {
    const { car, meta } = this.cab;
    R3.setFromMatrix4(car.group.matrixWorld);
    const m = R3.elements;
    const src = car.around;
    // Outside light on the sides of the vehicle, then through the windows, then back to the sides of the world.
    for (let j = 0; j < 6; j++) {
      OUT[j]!.set(0, 0, 0);
      const k = j >> 1;
      const s = j & 1 ? -1 : 1;
      for (let a = 0; a < 3; a++) {
        const w = m[k * 3 + a]! * s;
        OUT[j]!.addScaledVector(src[a * 2 + (w > 0 ? 0 : 1)]!, w * w);
      }
    }
    for (let i = 0; i < 6; i++) {
      IN[i]!.set(0, 0, 0);
      for (let j = 0; j < 6; j++) IN[i]!.addScaledVector(OUT[j]!, meta.hold[i]![j]! + steering.fill / 6);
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
const OUT = Array.from({ length: 6 }, () => new THREE.Vector3());
const IN = Array.from({ length: 6 }, () => new THREE.Vector3());
