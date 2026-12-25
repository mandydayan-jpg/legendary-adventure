import * as THREE from 'three';
import type { ArmSet } from './armoury.ts';
import type { ArmRig, Side } from './arms.ts';
import { FORE, UPPER } from './arms.ts';
import type { Engine } from './engine.ts';
import { LAYER } from './engine.ts';

interface Part {
  rig: ArmRig;
  bones: { value: Float32Array };
  /** The same for the shadow. */
  dark: { value: Float32Array };
  of: THREE.Mesh[];
}
/** The own arms where they stand in the world like everything else: a wall or a door hides the fingers behind it, and hand and forearm cast a shadow on what they touch. What they do is worked out elsewhere.
 * The upper arm casts none. It would lie on the wall as a spot without a body: the shadow of the player himself is not implemented yet. */
export class OwnArms {
  readonly set: ArmSet;
  private readonly parts: Readonly<Record<Side, Part>>;

  /** light: six colours for the sides of the world, kept up to date by the owner. */
  constructor(e: Engine, set: ArmSet, light: THREE.IUniform) {
    this.set = set;
    const make = (side: Side): Part => {
      const rig = set.rigs[side];
      const bones = { value: new Float32Array(rig.bones * 12) };
      const dark = { value: new Float32Array(rig.bones * 12) };
      const mesh = new THREE.Mesh(set.geometry[side], e.mats.gear(set.tex, { bones: rig.bones, mode: 'PROBE' }, { uBone: bones, uWeave: set.weave, uProbe: light }));
      const cast = new THREE.Mesh(set.geometry[side], e.mats.gearDepth(rig.bones, { uBone: dark }));
      mesh.layers.set(LAYER.NEAR);
      // The near and the middle shadow map draw what moves.
      cast.layers.set(LAYER.NEAR);
      cast.layers.enable(3);
      for (const m of [mesh, cast]) {
        m.frustumCulled = false;
        m.matrixAutoUpdate = false;
        m.visible = false;
      }
      e.scene.add(mesh);
      e.shadows.scene.add(cast);
      return { rig, bones, dark, of: [mesh, cast] };
    };
    this.parts = { L: make('L'), R: make('R') };
  }

  /** Nothing of them is in the picture until somebody shows them again. */
  hide(): void {
    for (const { of } of [this.parts.L, this.parts.R]) for (const m of of) m.visible = false;
  }
  /** rows: matrices of the bones, matrix: from their space to the world. */
  show(side: Side, rows: Float32Array, matrix: THREE.Matrix4): void {
    const { rig, bones, dark, of } = this.parts[side];
    bones.value = rows;
    // The whole upper arm shrinks to a point in the elbow.
    dark.value.set(rows);
    const { x, y, z } = rig.head[FORE]!;
    for (let i = 0; i < 3; i++) {
      const at = FORE * 12 + i * 4;
      dark.value.set([0, 0, 0, rows[at]! * x + rows[at + 1]! * y + rows[at + 2]! * z + rows[at + 3]!], UPPER * 12 + i * 4);
    }
    for (const m of of) {
      m.visible = true;
      m.matrix.copy(matrix);
      m.matrixWorldNeedsUpdate = true;
    }
  }
}
