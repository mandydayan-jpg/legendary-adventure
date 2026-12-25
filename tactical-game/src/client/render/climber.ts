import * as THREE from 'three';
import type { Climb } from '../../shared/climb.ts';
import type { ArmSet } from './armoury.ts';
import type { Engine } from './engine.ts';
import { LAYER } from './engine.ts';
import { LedgeArms } from './ledge.ts';

/** The own arms on the top of a wall. They stand in the world like everything else: the wall hides fingers behind its edge, and they cast a shadow on it. */
export class Climber {
  private readonly arms: LedgeArms;
  private readonly group = new THREE.Group();
  private readonly shade = new THREE.Group();
  private readonly right: THREE.Object3D[] = [];

  /** light: six colours for the sides of the world, kept up to date by the owner. */
  constructor(e: Engine, set: ArmSet, light: THREE.IUniform) {
    this.arms = new LedgeArms(set.rigs);
    for (const side of ['L', 'R'] as const) {
      const rig = set.rigs[side];
      const uBone = { value: this.arms.arms[side].pose.rows };
      const mesh = new THREE.Mesh(set.geometry[side], e.mats.gear(set.tex, { bones: rig.bones, mode: 'PROBE' }, { uBone, uWeave: set.weave, uProbe: light }));
      const cast = new THREE.Mesh(set.geometry[side], e.mats.gearDepth(rig.bones, { uBone }));
      mesh.layers.set(LAYER.NEAR);
      // The near and the middle shadow map draw what moves.
      cast.layers.set(LAYER.NEAR);
      cast.layers.enable(3);
      for (const m of [mesh, cast]) {
        m.frustumCulled = false;
        m.matrixAutoUpdate = false;
      }
      this.group.add(mesh);
      this.shade.add(cast);
      if (side === 'R') this.right.push(mesh, cast);
    }
    for (const g of [this.group, this.shade]) {
      g.matrixAutoUpdate = false;
      g.visible = false;
    }
    e.scene.add(this.group);
    e.shadows.scene.add(this.shade);
  }

  /** Call it after the camera is in its place. hands: 0 = still below the picture, 1 = on the wall. */
  update(p: Climb | null, hands: number, camera: THREE.Camera): void {
    const on = p !== null && hands > 0.01;
    this.group.visible = this.shade.visible = on;
    if (!on) return;
    camera.updateMatrixWorld();
    this.arms.solve(p, hands, camera.matrixWorld);
    for (const m of this.right) m.visible = p.high;
    for (const g of [this.group, this.shade]) {
      g.matrix.copy(this.arms.matrix);
      g.matrixWorldNeedsUpdate = true;
    }
  }
}
