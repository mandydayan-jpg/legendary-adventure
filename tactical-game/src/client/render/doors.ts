import * as THREE from 'three';
import { clamp, lerp } from '../../shared/math.ts';
import type { Door } from '../../shared/doors.ts';
import { doorYaw, LEAF, LEAF_HALF, leafAt } from '../../shared/doors.ts';
import { CHANNELS, toGeometry } from './city.ts';
import type { Engine } from './engine.ts';
import { LAYER } from './engine.ts';

/** Paint of the steel doors in linear light, the same as on the doors of the houses that cannot be entered, and of the wooden doors between rooms. */
const STEEL = [[0.078, 0.149, 0.094], [0.071, 0.141, 0.22], [0.157, 0.086, 0.055], [0.4, 0.37, 0.3]] as const;
const WOOD = [[0.95, 0.9, 0.82], [2.1, 2.05, 1.95], [0.7, 0.62, 0.55]] as const;
/** Places in the table of tiling materials: painted steel, rust, wood. */
const PAINT = 20;
const RUST = 17;
const TIMBER = 22;
/** Picture width of the light table: twelve texels of light and one of paint. */
const WIDE = 13;

type V3 = [number, number, number];
interface Look {
  /** Material, second material that shows through and how much, share of the paint, occlusion. */
  lay?: number;
  under?: number;
  mix?: number;
  paint?: boolean;
  tint?: V3;
  ao?: number;
}
/** Flat faces with hard edges, in metres. */
class Solid3 {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly uv: number[] = [];
  readonly mat: number[] = [];
  readonly tint: number[] = [];
  readonly idx: number[] = [];
  private readonly flip: boolean;
  constructor(mirrored: boolean) {
    this.flip = mirrored;
  }
  /** Four corners against the clock, seen from outside. Each can have its own occlusion. */
  quad(p: readonly [V3, V3, V3, V3], look: Look, ao: readonly [number, number, number, number] = [1, 1, 1, 1]): void {
    const { lay = PAINT, under = lay, mix = 0, paint = true, tint = [1, 1, 1] } = look;
    const q = this.flip ? p.map(([x, y, z]) => [-x, y, z] as V3) : p;
    const a = new THREE.Vector3(q[1]![0] - q[0]![0], q[1]![1] - q[0]![1], q[1]![2] - q[0]![2]);
    const b = new THREE.Vector3(q[3]![0] - q[0]![0], q[3]![1] - q[0]![1], q[3]![2] - q[0]![2]);
    const n = a.cross(b).normalize();
    if (this.flip) n.negate();
    const first = this.pos.length / 3;
    q.forEach(([x, y, z], i) => {
      this.pos.push(x, y, z);
      this.nor.push(n.x * 127, n.y * 127, n.z * 127);
      // The grain runs upwards, also on the narrow sides.
      this.uv.push((Math.abs(n.x) > 0.7 ? z : x) / 1.3, (Math.abs(n.y) > 0.7 ? z : y) / 1.3);
      this.mat.push(lay, under, mix * 255, paint ? 255 : 0);
      this.tint.push(tint[0] * 127.5, tint[1] * 127.5, tint[2] * 127.5, ao[i]! * (look.ao ?? 1) * 255);
    });
    if (this.flip) this.idx.push(first, first + 2, first + 1, first, first + 3, first + 2);
    else this.idx.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, look: Look): void {
    this.quad([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], look);
    this.quad([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], look);
    this.quad([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], look);
    this.quad([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], look);
    this.quad([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], look);
    this.quad([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], look);
  }
  /** Round bar from a to b with closed ends. */
  bar(a: V3, b: V3, r: number, look: Look, sides = 8): void {
    const A = new THREE.Vector3(...a);
    const d = new THREE.Vector3(...b).sub(A);
    const u = new THREE.Vector3(Math.abs(d.y) > Math.abs(d.x) + Math.abs(d.z) ? 1 : 0, Math.abs(d.y) > Math.abs(d.x) + Math.abs(d.z) ? 0 : 1, 0).cross(d).normalize();
    const v = d.clone().cross(u).normalize();
    const at = (k: number, end: 0 | 1, s = r): V3 => {
      const w = (k / sides) * Math.PI * 2;
      const c = Math.cos(w) * s;
      const e = Math.sin(w) * s;
      return [A.x + d.x * end + u.x * c + v.x * e, A.y + d.y * end + u.y * c + v.y * e, A.z + d.z * end + u.z * c + v.z * e];
    };
    for (let k = 0; k < sides; k++) {
      this.quad([at(k, 0), at(k + 1, 0), at(k + 1, 1), at(k, 1)], look);
      this.quad([at(k, 1), at(k + 1, 1), at(k + 1, 1, 0.001), at(k, 1, 0.001)], look);
      this.quad([at(k + 1, 0), at(k, 0), at(k, 0, 0.001), at(k + 1, 0, 0.001)], look);
    }
  }
  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(this.nor), 3, true));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('aMat', new THREE.BufferAttribute(new Uint8Array(this.mat), 4));
    g.setAttribute('aTint', new THREE.BufferAttribute(new Uint8Array(this.tint), 4, true));
    g.setIndex(this.idx);
    return g;
  }
}

/** One leaf around the middle of its swing solid. The hinge is on the right (+x) of the right leaf, its mirror image is the left one. */
function leaf(steel: boolean, mirrored: boolean): THREE.BufferGeometry {
  const g = new Solid3(mirrored);
  const { low, high } = LEAF;
  const w = LEAF_HALF;
  const t = LEAF.thick / 2;
  const base: Look = steel ? { lay: PAINT, under: RUST, mix: 0.24 } : { lay: TIMBER, under: 23, mix: 0.12 };
  const worn: Look = steel ? { ...base, mix: 0.4 } : { ...base, mix: 0.3 };
  // Fields between the stiles and the rails: pressed steel has three, joinery two.
  const fields = steel ? [[0.15, 0.78], [0.9, 1.33], [1.45, 2.07]] : [[0.2, 0.86], [1.06, 2.04]];
  const inset = steel ? 0.085 : 0.1;
  for (const s of [1, -1] as const) {
    // One side of the leaf. For the far side the picture is turned about the upright axis.
    const face = (x0: number, y0: number, x1: number, y1: number, z: number, look: Look, ao = 1): void => {
      const c = [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]] as [V3, V3, V3, V3];
      g.quad(s > 0 ? c : [[x1, y0, -z], [x0, y0, -z], [x0, y1, -z], [x1, y1, -z]], look, [ao, ao, ao, ao]);
    };
    const slope = (a: V3, b: V3, c: V3, d: V3, look: Look, ao: [number, number, number, number]): void => {
      const z = (p: V3): V3 => [p[0], p[1], p[2] * s];
      if (s > 0) g.quad([a, b, c, d], look, ao);
      else g.quad([z(b), z(a), z(d), z(c)], look, [ao[1], ao[0], ao[3], ao[2]]);
    };
    // Stiles, the one with the handle more worn, then the rails, the lowest splashed from the street.
    face(-w, low, -w + inset, high, t, { ...worn, mix: worn.mix! - 0.03 });
    face(w - inset, low, w, high, t, base);
    let y: number = low;
    fields.forEach(([a, b], i) => {
      face(-w + inset, y, w - inset, a!, t, i ? base : worn);
      y = b!;
      const x0 = -w + inset;
      const x1 = w - inset;
      const rings = steel ? [[0, 0], [0.007, 0.008], [0.03, 0.008], [0.044, 0.001]] : [[0, 0], [0.012, 0.013], [0.05, 0.013], [0.085, 0.004]];
      for (let k = 0; k + 1 < rings.length; k++) {
        const [i0, d0] = rings[k]! as [number, number];
        const [i1, d1] = rings[k + 1]! as [number, number];
        const [z0, z1] = [t - d0, t - d1];
        const deep = (d: number): number => (d > 0.005 ? 0.62 : 1);
        const ao: [number, number, number, number] = [deep(d0), deep(d0), deep(d1), deep(d1)];
        const o = [x0 + i0, a! + i0, x1 - i0, b! - i0] as const;
        const n = [x0 + i1, a! + i1, x1 - i1, b! - i1] as const;
        slope([o[0], o[1], z0], [o[2], o[1], z0], [n[2], n[1], z1], [n[0], n[1], z1], base, ao);
        slope([o[2], o[3], z0], [o[0], o[3], z0], [n[0], n[3], z1], [n[2], n[3], z1], base, ao);
        slope([o[2], o[1], z0], [o[2], o[3], z0], [n[2], n[3], z1], [n[2], n[1], z1], base, ao);
        slope([o[0], o[3], z0], [o[0], o[1], z0], [n[0], n[1], z1], [n[0], n[3], z1], base, ao);
      }
      const [li, ld] = rings.at(-1)! as [number, number];
      face(x0 + li, a! + li, x1 - li, b! - li, t - ld, i === 0 ? { ...base, mix: base.mix! + 0.08 } : base);
    });
    face(-w + inset, y, w - inset, high, t, base);
    // Lever on a plate, a keyhole below it, and a pull on the leaf that is worn by hands.
    const hx = -w + 0.05;
    const bare: Look = { lay: PAINT, under: RUST, mix: 0.2, paint: false, tint: [0.3, 0.29, 0.27] };
    const zt = t * s;
    const out = (d: number): number => zt + d * s;
    g.box(hx - 0.02, 0.93, Math.min(zt, out(0.004)), hx + 0.02, 1.13, Math.max(zt, out(0.004)), bare);
    g.bar([hx, 1.06, out(0.003)], [hx, 1.06, out(0.05)], 0.0085, bare);
    g.bar([hx - 0.008, 1.06, out(0.046)], [hx + 0.118, 1.056, out(0.046)], 0.0085, bare);
    g.box(hx - 0.003, 0.965, Math.min(out(0.003), out(0.0048)), hx + 0.003, 0.985, Math.max(out(0.003), out(0.0048)), { lay: PAINT, paint: false, tint: [0.02, 0.02, 0.02] });
  }
  // Narrow sides.
  const edge: Look = { ...worn, ao: 0.7 };
  g.quad([[w, low, t], [w, low, -t], [w, high, -t], [w, high, t]], edge);
  g.quad([[-w, low, -t], [-w, low, t], [-w, high, t], [-w, high, -t]], edge);
  g.quad([[-w, high, t], [w, high, t], [w, high, -t], [-w, high, -t]], edge);
  g.quad([[-w, low, -t], [w, low, -t], [w, low, t], [-w, low, t]], edge);
  for (const y of [0.32, 1.1, 1.9]) g.bar([w + 0.008, y - 0.045, 0], [w + 0.008, y + 0.045, 0], 0.011, { lay: PAINT, under: RUST, mix: 0.42, paint: false, tint: [0.2, 0.18, 0.16] }, 6);
  // A strip on the right leaf covers the gap to the left one.
  if (!mirrored) g.box(-w - 0.018, low, t, -w + 0.012, high, t + 0.005, worn);
  return g.geometry();
}
/** The same from far away, and for the shadow maps. */
function slab(): THREE.BufferGeometry {
  const g = new Solid3(false);
  g.box(-LEAF_HALF - 0.003, LEAF.low, -LEAF.thick / 2, LEAF_HALF + 0.003, LEAF.high, LEAF.thick / 2, { mix: 0.24, under: RUST, ao: 0.92 });
  return g.geometry();
}

interface Set3 {
  mesh: THREE.InstancedMesh;
  row: THREE.InstancedBufferAttribute;
}

/** All doors that can be opened: two leaves each, drawn with instancing. Every leaf has its own light, because it stands between two rooms or between a room and the street. */
export class DoorView {
  readonly group = new THREE.Group();
  readonly shadows = new THREE.Group();
  private readonly doors: readonly Door[];
  private readonly e: Engine;
  /** Steel right, steel left, wood right, wood left, all from far away. */
  private readonly near: Set3[];
  private readonly far: Set3;
  private readonly shadow: THREE.InstancedMesh;
  private readonly table: THREE.DataTexture;
  private readonly light: Float32Array;
  /** Light that arrives at each closed door from the outside, from the inside and from above, six channels each. */
  private readonly sides: Float32Array;
  /** Share of the swing that was drawn last. */
  private readonly drawn: Float64Array;
  private readonly at = new THREE.Vector3(1e9, 0, 0);
  private busy = false;
  private readonly detail: number;
  private readonly reach: number;

  constructor(e: Engine, doors: readonly Door[]) {
    this.e = e;
    this.doors = doors;
    this.detail = Math.max(14, e.q.nearDist * 0.7);
    this.reach = e.q.propsM + 20;
    const inner = doors.filter((q) => q.inner);
    const rows = doors.length * 2 + inner.length;
    this.light = new Float32Array(WIDE * rows * 4);
    this.table = new THREE.DataTexture(this.light, WIDE, rows, THREE.RGBAFormat, THREE.FloatType);
    this.table.minFilter = this.table.magFilter = THREE.NearestFilter;
    this.drawn = new Float64Array(doors.length).fill(Number.NaN);
    const mat = e.mats.level(e.textures, false, 'CUBES', { uCubes: { value: this.table } });
    const make = (g: THREE.BufferGeometry, m: THREE.Material, n: number): Set3 => {
      const row = new THREE.InstancedBufferAttribute(new Float32Array(n), 1);
      g.setAttribute('aRow', row);
      const mesh = new THREE.InstancedMesh(g, m, n);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      return { mesh, row };
    };
    this.near = [[true, false], [true, true], [false, false], [false, true]].map(([steel, left]) => make(leaf(steel!, left!), mat, doors.length));
    this.far = make(slab(), mat, doors.length * 2);
    const box = slab();
    this.shadow = new THREE.InstancedMesh(box, e.mats.depth(), doors.length * 2);
    this.shadow.frustumCulled = false;
    this.shadow.matrixAutoUpdate = false;
    this.shadow.layers.enableAll();
    this.shadows.add(this.shadow);
    // Openings between rooms get a wooden frame. Those to the street have one in the baked village.
    const frames = e.city.part('door_frame', 0).map((d) => {
      // Parts of the library keep their own occlusion beside the materials, here it is part of the colour.
      for (let v = 0; v < d.mat.length; v += 4) {
        d.tint[v + 3] = d.mat[v + 3]!;
        d.mat[v + 3] = 0;
      }
      const s = make(toGeometry(d), mat, inner.length);
      inner.forEach((q, i) => {
        s.mesh.setMatrixAt(i, M.compose(P.set(q.x + q.nx * 0.094, q.y, q.z + q.nz * 0.094), Q.setFromAxisAngle(UP, doorYaw(q)), S.set(0.001, 0.001, 0.00062)));
        s.row.setX(i, doors.length * 2 + i);
      });
      s.mesh.count = inner.length;
      return s;
    });
    for (const s of [...this.near, this.far, ...frames]) {
      s.mesh.layers.set(LAYER.ALL);
      this.group.add(s.mesh);
    }
    doors.forEach((q, i) => {
      const list = q.inner ? WOOD : STEEL;
      const c = list[Math.min(list.length - 1, Math.floor(q.look * list.length))]!;
      for (const k of [0, 1]) this.light.set([...c, ((q.id * 0.6180339 + k * 0.37) % 1)], ((i * 2 + k) * WIDE + 12) * 4);
    });
    // The frames in the baked village know the light on both sides of a doorway. Between rooms the light of the air on both sides has to do.
    this.sides = new Float32Array(doors.length * CHANNELS * 3);
    const cube = new Float32Array(CHANNELS * 6);
    doors.forEach((q, i) => {
      const from = (dx: number, dz: number): number => (dx > 0.5 ? 0 : dx < -0.5 ? 1 : dz > 0 ? 4 : 5) * CHANNELS;
      const put = (k: number, at: number): void => this.sides.set(cube.subarray(at, at + CHANNELS), (i * 3 + k) * CHANNELS);
      if (!q.inner && e.city.near('door_frame', q.x, q.y, q.z, 1.1, 0.8, cube)) {
        put(0, from(q.nx, q.nz));
        put(1, from(-q.nx, -q.nz));
        put(2, 2 * CHANNELS);
        return;
      }
      for (const k of [0, 1] as const) {
        const d = k ? -1.3 : 1.3;
        e.city.probe(q.x + q.nx * d, q.y + 1.1, q.z + q.nz * d, cube);
        // The side of the leaf looks into the room, away from the wall.
        put(k, from(k ? -q.nx : q.nx, k ? -q.nz : q.nz));
        if (!k) put(2, 2 * CHANNELS);
      }
    });
    inner.forEach((q, i) => {
      const row = doors.length * 2 + i;
      this.light.set([1, 1, 1, q.look], (row * WIDE + 12) * 4);
      this.lit(row, q, 0);
    });
  }

  /** Light on a leaf by how far it is open: closed, one face looks to the outside and one to the inside. Open, both stand on the side to which it went. */
  private lit(row: number, q: Door, at: number): void {
    const { sides, light } = this;
    const o = q.id * 3 * CHANNELS;
    const here = at >= 0 ? 0 : 1;
    const open = Math.min(1, Math.abs(at));
    for (let f = 0; f < 6; f++) {
      const [dx, dy, dz] = AXES[f]!;
      const along = dx * q.nx + dz * q.nz;
      const to = (row * WIDE + f * 2) * 4;
      for (let c = 0; c < CHANNELS; c++) {
        const [a, b, up] = [sides[o + c]!, sides[o + CHANNELS + c]!, sides[o + 2 * CHANNELS + c]!];
        const shut = along > 0.5 ? a : along < -0.5 ? b : (a + b) / 2;
        light[to + c] = dy > 0 ? up : lerp(shut, here ? b : a, open);
      }
    }
    this.table.needsUpdate = true;
  }

  /** share: how far the picture is between the last two steps of the rules. */
  update(eye: THREE.Vector3, share: number): void {
    let moved = false;
    this.doors.forEach((q, i) => {
      const at = lerp(q.was, q.at, clamp(share, 0, 1));
      if (at === this.drawn[i]) return;
      this.drawn[i] = at;
      moved = true;
      for (const k of [0, 1] as const) this.lit(i * 2 + k, q, at);
    });
    // The wide shadow map only follows when a door starts or comes to rest.
    if (moved !== this.busy) this.e.shadows.farDirty = true;
    this.busy = moved;
    if (!moved && this.at.distanceToSquared(eye) < 2) return;
    this.at.copy(eye);
    const n = [0, 0, 0, 0];
    let nf = 0;
    let ns = 0;
    this.doors.forEach((q, i) => {
      const d = Math.hypot(q.x - eye.x, q.z - eye.z);
      if (d > this.reach) return;
      for (const k of [0, 1] as const) {
        this.place(q, k, this.drawn[i]!);
        this.shadow.setMatrixAt(ns++, M);
        if (d < this.detail) {
          const j = (q.inner ? 2 : 0) + (k ? 0 : 1);
          this.near[j]!.mesh.setMatrixAt(n[j]!, M);
          this.near[j]!.row.setX(n[j]!++, i * 2 + k);
        } else {
          this.far.mesh.setMatrixAt(nf, M);
          this.far.row.setX(nf++, i * 2 + k);
        }
      }
    });
    this.near.forEach((s, j) => show(s, n[j]!));
    show(this.far, nf);
    this.shadow.count = ns;
    this.shadow.visible = ns > 0;
    this.shadow.instanceMatrix.needsUpdate = true;
  }

  /** Leaves the place of a leaf in M. k: 0 = left, 1 = right, seen from outside. */
  private place(q: Door, k: 0 | 1, at: number): void {
    leafAt(k ? 1 : -1, at, SWING);
    const yaw = doorYaw(q);
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    M.compose(P.set(q.x + SWING.x * c + SWING.z * s, q.y, q.z - SWING.x * s + SWING.z * c), Q.setFromAxisAngle(UP, yaw + SWING.turn), S.setScalar(1));
  }
}
function show(s: Set3, n: number): void {
  s.mesh.count = n;
  s.mesh.visible = n > 0;
  s.mesh.instanceMatrix.needsUpdate = true;
  s.row.needsUpdate = true;
}
/** Sides of a light cube in the order of City.probe. */
const AXES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const;
const SWING = { x: 0, z: 0, turn: 0 };
const UP = new THREE.Vector3(0, 1, 0);
const M = new THREE.Matrix4();
const P = new THREE.Vector3();
const Q = new THREE.Quaternion();
const S = new THREE.Vector3();
