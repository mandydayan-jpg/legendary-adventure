import * as THREE from 'three';
import { CORE_HALF, MAP_HALF } from '../../shared/config.ts';
import { Rng } from '../../shared/math.ts';
import type { Outskirts, Thing } from '../../shared/outskirts.ts';
import { duneHeight, noise, roadDistance } from '../../shared/terrain.ts';
import type { City, Kind } from './city.ts';
import { toGeometry } from './city.ts';

interface Batch {
  things: Thing[];
  plant: boolean;
  /** Small parts have no far version. */
  small: boolean;
  near: THREE.InstancedMesh[];
  far: THREE.InstancedMesh[];
  nearShadow: THREE.InstancedMesh[];
  farShadow: THREE.InstancedMesh[];
}
export interface ScatterMaterials {
  loose: THREE.Material;
  prop: THREE.Material;
  leaves: THREE.Material;
  depth: THREE.Material;
  leafDepth: THREE.Material;
}

const CELL = 40;

/** Everything that stands in the open country, drawn with InstancedMesh and only as far as the device profile allows. */
export class Scatter {
  readonly group = new THREE.Group();
  readonly shadows = new THREE.Group();
  private readonly batches = new Map<string, Batch>();
  private readonly cells = new Map<string, Map<number, Thing[]>>();
  private readonly at = new THREE.Vector2(1e9, 0);
  private readonly detail: number;
  private readonly propsM: number;
  private readonly plantsM: number;
  /** Target plates in the order of the shooting lane, and how far each has folded back, 0-1. */
  private readonly plates: Thing[];
  private readonly folded = new Map<Thing, number>();
  visible = 0;

  constructor(city: City, mats: ScatterMaterials, out: Outskirts, tier: number, detail: number, propsM: number, plantsM: number) {
    this.detail = detail;
    this.propsM = propsM;
    this.plantsM = plantsM;
    const things = out.things.slice();
    this.plates = things.filter((t) => t.part === 'target');
    // Shrubs in the flats, stones on gravel. They have no collision.
    const rng = new Rng(4711);
    const n = [3200, 6500, 12000][tier]!;
    for (let i = 0; i < n; i++) {
      const x = rng.range(-MAP_HALF, MAP_HALF);
      const z = rng.range(-MAP_HALF, MAP_HALF);
      const e = Math.max(Math.abs(x), Math.abs(z));
      if (e < CORE_HALF + 1) continue;
      const rd = roadDistance(x, z);
      const g = noise(x * 0.013, z * 0.013, 91, 3);
      const clump = noise(x * 0.06, z * 0.06, 23, 2);
      const h = duneHeight(x, z);
      const stone = rng.chance(0.4);
      if (stone ? rd < -1 || g < 0.44 : rd < 1.2 || h > 3 || clump < 0.5 || g < 0.36) continue;
      things.push(
        stone
          ? { part: `stone_${rng.int(0, 2)}`, x, y: h - 0.03, z, yaw: rng.range(0, 360), s: rng.range(0.6, 1.5) }
          : { part: `shrub_${rng.int(0, 3)}`, x, y: h - 0.05, z, yaw: rng.range(0, 360), s: rng.range(0.6, 1.5) },
      );
    }
    for (const t of things) {
      let c = this.cells.get(t.part);
      if (!c) this.cells.set(t.part, (c = new Map()));
      const k = Math.floor((t.z + 2000) / CELL) * 1000 + Math.floor((t.x + 2000) / CELL);
      const l = c.get(k);
      if (l) l.push(t);
      else c.set(k, [t]);
    }
    const mat = [mats.loose, mats.prop, mats.leaves];
    const dep = [mats.depth, mats.depth, mats.leafDepth];
    for (const [part, cells] of this.cells) {
      const all = [...cells.values()].flat();
      const plant = /^(palm|tree|shrub)/.test(part);
      const small = /^(stone|jerrycan|ammobox|panel)/.test(part);
      const cap = Math.min(all.length, plant || small ? [220, 420, 900][tier]! : 160);
      const make = (lod: 0 | 1, m: readonly THREE.Material[], count: number): THREE.InstancedMesh[] =>
        city.part(part, lod).map((d) => {
          const q = new THREE.InstancedMesh(toGeometry(d), m[d.kind as Kind], count);
          q.count = 0;
          q.frustumCulled = false;
          q.matrixAutoUpdate = false;
          return q;
        });
      const nearCap = Math.min(cap, 90);
      const b: Batch = { things: all, plant, small, near: make(0, mat, nearCap), far: small ? [] : make(1, mat, cap), nearShadow: make(0, dep, nearCap), farShadow: small || /^shrub/.test(part) ? [] : make(1, dep, cap) };
      this.batches.set(part, b);
      this.group.add(...b.near, ...b.far);
      this.shadows.add(...b.nearShadow, ...b.farShadow);
    }
    for (const b of this.batches.values()) for (const m of [...b.nearShadow, ...b.farShadow]) m.layers.enableAll();
  }

  /** Fills the instance lists around the eye again after it has moved a few metres. */
  update(eye: THREE.Vector3): void {
    if (Math.hypot(eye.x - this.at.x, eye.z - this.at.y) < 5) return;
    this.at.set(eye.x, eye.z);
    this.visible = 0;
    for (const [part, b] of this.batches) this.visible += this.fill(part, b, eye);
  }

  /** Folds a target back, 0 = standing, 1 = lying. */
  fold(i: number, k: number, eye: THREE.Vector3): void {
    const t = this.plates[i];
    if (!t || (this.folded.get(t) ?? 0) === k) return;
    this.folded.set(t, k);
    this.fill('target', this.batches.get('target')!, eye);
  }

  private fill(part: string, b: Batch, eye: THREE.Vector3): number {
    const reach = b.small ? this.plantsM * 0.45 : b.plant ? (part.startsWith('shrub') ? this.plantsM * 0.6 : this.plantsM * 2) : Math.max(this.propsM, part === 'target' || part === 'boulder' ? 330 : 0);
    const near = b.small ? reach : Math.max(16, this.detail) * (b.plant ? 0.75 : 1);
    const cells = this.cells.get(part)!;
    const found: [number, Thing][] = [];
    for (let cz = Math.floor((eye.z - reach + 2000) / CELL); cz <= Math.floor((eye.z + reach + 2000) / CELL); cz++)
      for (let cx = Math.floor((eye.x - reach + 2000) / CELL); cx <= Math.floor((eye.x + reach + 2000) / CELL); cx++)
        for (const t of cells.get(cz * 1000 + cx) ?? []) {
          const d = Math.hypot(t.x - eye.x, t.z - eye.z);
          if (d < reach) found.push([d, t]);
        }
    found.sort((x, y) => x[0] - y[0]);
    let nn = 0;
    let nf = 0;
    const capN = b.near[0]?.instanceMatrix.count ?? 0;
    const capF = b.far[0]?.instanceMatrix.count ?? 0;
    for (const [d, t] of found) {
      TURN.set(-(this.folded.get(t) ?? 0) * 1.5, (t.yaw * Math.PI) / 180, 0);
      const m = PLACE.compose(AT.set(t.x, t.y, t.z), SPIN.setFromEuler(TURN), SIZE.setScalar(t.s * 0.001));
      if (d < near && nn < capN) {
        for (const x of [...b.near, ...b.nearShadow]) x.setMatrixAt(nn, m);
        nn++;
      } else if (nf < capF) {
        for (const x of [...b.far, ...b.farShadow]) x.setMatrixAt(nf, m);
        nf++;
      }
    }
    for (const [list, c] of [[b.near, nn], [b.nearShadow, nn], [b.far, nf], [b.farShadow, nf]] as const)
      for (const x of list) {
        x.count = c;
        x.visible = c > 0;
        x.instanceMatrix.needsUpdate = true;
      }
    return nn + nf;
  }
}
const PLACE = new THREE.Matrix4();
const SPIN = new THREE.Quaternion();
const TURN = new THREE.Euler(0, 0, 0, 'YXZ');
const AT = new THREE.Vector3();
const SIZE = new THREE.Vector3();
