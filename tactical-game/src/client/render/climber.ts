import type * as THREE from 'three';
import type { Climb } from '../../shared/climb.ts';
import { LedgeArms } from './ledge.ts';
import type { OwnArms } from './own.ts';

/** The own arms on the top of a wall. */
export class Climber {
  private readonly arms: LedgeArms;
  private readonly own: OwnArms;

  constructor(own: OwnArms) {
    this.own = own;
    this.arms = new LedgeArms(own.set.rigs);
  }

  /** Call it after the camera is in its place. hands: 0 = still below the picture, 1 = on the wall. A vault needs only the left hand, the other one keeps the weapon. */
  update(p: Climb | null, hands: number, camera: THREE.Camera): void {
    if (!p || hands <= 0.01) return;
    camera.updateMatrixWorld();
    const { arms, own } = this;
    arms.solve(p, hands, camera.matrixWorld);
    own.show('L', arms.arms.L.pose.rows, arms.matrix);
    if (p.high) own.show('R', arms.arms.R.pose.rows, arms.matrix);
  }
}
