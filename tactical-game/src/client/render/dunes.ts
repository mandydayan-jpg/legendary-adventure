import * as THREE from 'three';
import { MAP_HALF } from '../../shared/config.ts';
import { CORE_HALF } from '../../shared/config.ts';
import { duneHeight, LANDING_ZONES, noise, RANGE, ROADS, smooth } from '../../shared/terrain.ts';
import type { LevelTextures, Materials } from './materials.ts';

const N = 32;
const W = N + 3;
/** Tiles of 125 m split into 62.5 m and 31.25 m near the eye. Beyond the map the sand goes on in tiles of 500 m. */
const ROOT = 125;
const LEAF = 31.25;
const BEYOND = 500;

interface Tile {
  x: number;
  z: number;
  size: number;
  slot: number;
  lo: number;
  hi: number;
  used: number;
}

/**
 * Sand around the village: one grid drawn as many instances in a single call. Each instance reads its heights from one layer of an array texture.
 * The heights come from the same function as the walkable ground, so feet and wheels touch what is drawn.
 */
export class Dunes {
  /** What the camera sees, what throws shadows and a coarse version for reflections. */
  readonly main: THREE.Mesh;
  readonly cast: THREE.Mesh;
  readonly wide: THREE.Mesh;
  private readonly tiles = new Map<string, Tile>();
  private readonly free: number[] = [];
  private readonly tex: THREE.DataArrayTexture;
  private readonly heights: Float32Array;
  private readonly frustum = new THREE.Frustum();
  private readonly box = new THREE.Box3();
  private readonly m = new THREE.Matrix4();
  private readonly budget: number;
  private readonly view: number;
  private stamp = 0;
  private all: Tile[] = [];
  private coarse: Tile[] = [];
  count = 0;
  constructor(mats: Materials, u: LevelTextures, layer: (id: string) => number, slots: number, view: number) {
    this.budget = slots;
    this.view = view;
    this.heights = new Float32Array(W * W * slots);
    this.tex = new THREE.DataArrayTexture(this.heights, W, W, slots);
    this.tex.format = THREE.RedFormat;
    this.tex.type = THREE.FloatType;
    this.tex.minFilter = this.tex.magFilter = THREE.NearestFilter;
    this.tex.generateMipmaps = false;
    this.tex.needsUpdate = true;
    for (let i = slots - 1; i >= 0; i--) this.free.push(i);
    const uH = { value: this.tex };
    const mat = mats.dunes(u, uH, layer);
    this.main = this.instances(mat);
    this.wide = this.instances(mat);
    this.cast = this.instances(mats.duneDepth(uH));
    this.main.renderOrder = 6;
  }

  private instances(mat: THREE.Material): THREE.Mesh {
    const p: number[] = [];
    const idx: number[] = [];
    for (let z = 0; z <= N; z++) for (let x = 0; x <= N; x++) p.push(x, z, 0);
    for (let z = 0; z < N; z++)
      for (let x = 0; x < N; x++) {
        const a = z * (N + 1) + x;
        idx.push(a, a + N + 1, a + 1, a + 1, a + N + 1, a + N + 2);
      }
    // Skirts hide the gaps between tiles of different size.
    for (let e = 0; e < 4; e++) {
      const o = p.length / 3;
      const at = (i: number): [number, number] => (e === 0 ? [i, 0] : e === 1 ? [i, N] : e === 2 ? [0, i] : [N, i]);
      for (let i = 0; i <= N; i++) p.push(...at(i), 1);
      for (let i = 0; i < N; i++) {
        const [x0, z0] = at(i);
        const [x1, z1] = at(i + 1);
        const a = z0 * (N + 1) + x0;
        const b = z1 * (N + 1) + x1;
        idx.push(a, b, o + i, b, o + i + 1, o + i);
      }
    }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(p), 3));
    g.setIndex(idx);
    const t = new THREE.InstancedBufferAttribute(new Float32Array(this.budget * 4), 4);
    t.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aTile', t);
    g.instanceCount = 0;
    const m = new THREE.Mesh(g, mat);
    m.frustumCulled = false;
    m.matrixAutoUpdate = false;
    return m;
  }

  private get(x: number, z: number, size: number): Tile | null {
    const t = this.tiles.get(`${x},${z},${size}`);
    if (t) t.used = this.stamp;
    return t ?? null;
  }

  private make(x: number, z: number, size: number): Tile | null {
    let slot = this.free.pop();
    if (slot === undefined) {
      let old: [string, Tile] | null = null;
      for (const e of this.tiles) if (e[1].used < this.stamp - 1 && (!old || e[1].used < old[1].used)) old = e;
      if (!old) return null;
      this.tiles.delete(old[0]);
      slot = old[1].slot;
    }
    const e = size / N;
    let lo = Infinity;
    let hi = -Infinity;
    let k = slot * W * W;
    for (let iz = -1; iz <= N + 1; iz++)
      for (let ix = -1; ix <= N + 1; ix++) {
        const h = duneHeight(x + ix * e, z + iz * e);
        this.heights[k++] = h;
        if (h < lo) lo = h;
        if (h > hi) hi = h;
      }
    this.tex.addLayerUpdate(slot);
    this.tex.needsUpdate = true;
    const t: Tile = { x, z, size, slot, lo: lo - size * 0.05, hi, used: this.stamp };
    this.tiles.set(`${x},${z},${size}`, t);
    return t;
  }

  /** Chooses the tiles for this position. Creates at most `limit` new ones. */
  update(eye: THREE.Vector3, camera: THREE.PerspectiveCamera, limit: number): void {
    this.stamp++;
    let left = limit;
    this.all = [];
    this.coarse = [];
    const dist = (x: number, z: number, s: number): number => {
      const dx = Math.max(x - eye.x, eye.x - x - s, 0);
      const dz = Math.max(z - eye.z, eye.z - z - s, 0);
      return Math.sqrt(dx * dx + dz * dz);
    };
    const need = (x: number, z: number, s: number): Tile | null => {
      const t = this.get(x, z, s);
      if (t || left <= 0) return t;
      left--;
      return this.make(x, z, s);
    };
    const visit = (x: number, z: number, s: number): void => {
      const d = dist(x, z, s);
      if (d > this.view) return;
      const own = need(x, z, s);
      if (s > LEAF && d < s * 0.95) {
        const h = s / 2;
        const kids: [number, number][] = [[x, z], [x + h, z], [x, z + h], [x + h, z + h]];
        if (kids.map(([a, b]) => need(a, b, h)).every(Boolean)) {
          for (const [a, b] of kids) visit(a, b, h);
          return;
        }
      }
      if (own) this.all.push(own);
    };
    for (let z = -MAP_HALF; z < MAP_HALF; z += ROOT)
      for (let x = -MAP_HALF; x < MAP_HALF; x += ROOT) {
        if (x >= -CORE_HALF && x + ROOT <= CORE_HALF && z >= -CORE_HALF && z + ROOT <= CORE_HALF) continue;
        visit(x, z, ROOT);
        const t = this.get(x, z, ROOT);
        if (t && dist(x, z, ROOT) < Math.min(this.view, 520)) this.coarse.push(t);
      }
    const far = MAP_HALF + BEYOND * 2;
    for (let z = -far; z < far; z += BEYOND)
      for (let x = -far; x < far; x += BEYOND) {
        if (x >= -MAP_HALF && x + BEYOND <= MAP_HALF && z >= -MAP_HALF && z + BEYOND <= MAP_HALF) continue;
        if (dist(x, z, BEYOND) > this.view) continue;
        const t = need(x, z, BEYOND);
        if (t) this.all.push(t);
      }
    this.frustum.setFromProjectionMatrix(this.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    this.fill(this.main, this.all.filter((t) => {
      this.box.min.set(t.x, t.lo, t.z);
      this.box.max.set(t.x + t.size, t.hi, t.z + t.size);
      return this.frustum.intersectsBox(this.box);
    }));
    this.fill(this.cast, this.all.filter((t) => t.size < BEYOND));
    this.fill(this.wide, this.coarse);
    this.count = this.all.length;
  }

  private fill(m: THREE.Mesh, list: readonly Tile[]): void {
    const g = m.geometry as THREE.InstancedBufferGeometry;
    const a = g.getAttribute('aTile') as THREE.InstancedBufferAttribute;
    list.forEach((t, i) => a.setXYZW(i, t.x, t.z, t.size, t.slot));
    a.needsUpdate = true;
    g.instanceCount = list.length;
    m.visible = list.length > 0;
  }
}

/** Overview of the open country, one texel per metre: distance to the next road, gravel, hollows and crests. */
export async function wideMap(size: number, pause: () => Promise<void>): Promise<THREE.DataTexture> {
  const d = new Uint8Array(size * size * 4);
  const s = (MAP_HALF * 2) / size;
  const M = Math.min(512, size);
  const ms = (MAP_HALF * 2) / M;
  const h = new Float32Array(M * M);
  let last = performance.now();
  const rest = async (): Promise<void> => {
    if (performance.now() - last > 24) {
      await pause();
      last = performance.now();
    }
  };
  for (let z = 0; z < M; z++) {
    for (let x = 0; x < M; x++) h[z * M + x] = duneHeight((x + 0.5) * ms - MAP_HALF, (z + 0.5) * ms - MAP_HALF);
    await rest();
  }
  // Average height around every point, by two box filters in each direction.
  const R = Math.max(2, Math.round(11 / ms));
  let a = h.slice();
  for (let pass = 0; pass < 4; pass++) {
    const b = new Float32Array(M * M);
    const step = pass % 2 ? M : 1;
    for (let i = 0; i < M; i++) {
      const o = pass % 2 ? i : i * M;
      let sum = 0;
      for (let k = -R; k <= R; k++) sum += a[o + Math.min(M - 1, Math.max(0, k)) * step]!;
      for (let k = 0; k < M; k++) {
        b[o + k * step] = sum / (2 * R + 1);
        sum += a[o + Math.min(M - 1, k + R + 1) * step]! - a[o + Math.max(0, k - R) * step]!;
      }
    }
    a = b;
    await rest();
  }
  const at = (f: Float32Array, x: number, z: number): number => f[Math.min(M - 1, Math.max(0, Math.floor((z + MAP_HALF) / ms))) * M + Math.min(M - 1, Math.max(0, Math.floor((x + MAP_HALF) / ms)))]!;
  for (let iz = 0; iz < size; iz++) {
    for (let ix = 0; ix < size; ix++) {
      const x = (ix + 0.5) * s - MAP_HALF;
      const z = (iz + 0.5) * s - MAP_HALF;
      let rd = 12;
      for (const r of ROADS) {
        const u = r.axis === 'x' ? x : z;
        const t = Math.abs((r.axis === 'x' ? z : x) - r.c);
        if (t < rd && u > r.a - 2 && u < r.b + 2) rd = t;
      }
      for (const [lx, lz] of LANDING_ZONES) rd = Math.min(rd, 3.35 + Math.max(0, Math.sqrt((x - lx) * (x - lx) + (z - lz) * (z - lz)) - 22) * 0.4);
      const rx = Math.max(RANGE.x - 6 - x, x - RANGE.x - RANGE.length - 3, 0);
      rd = Math.min(rd, 3.5 + Math.max(0, Math.sqrt(rx * rx + (Math.max(Math.abs(z - RANGE.z) - 4, 0)) ** 2)) * 0.45);
      const y = at(h, x, z);
      const g = smooth(0.5, 0.64, noise(x * 0.013, z * 0.013, 91, 3)) * (1 - smooth(0.35, 1.7, y)) * smooth(3, 9, Math.max(Math.abs(x), Math.abs(z)) - CORE_HALF + 8);
      const o = (iz * size + ix) * 4;
      d[o] = (Math.min(rd, 12) / 12) * 255;
      d[o + 1] = g * 235;
      d[o + 2] = Math.min(255, Math.max(0, 127 + (y - at(a, x, z)) * 62));
      d[o + 3] = 255;
    }
    await rest();
  }
  const t = new THREE.DataTexture(d, size, size, THREE.RGBAFormat);
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}
