import * as THREE from 'three';
import { CORE_HALF } from '../../shared/config.ts';
import type { Num, Pack } from './assets.ts';

/** Vertex data of the level, rebuilt in the browser from a small library of parts and the list of places where they stand. */
interface PartInfo {
  n: string;
  lo: [number, number, number];
  hi: [number, number, number];
  fine: boolean;
  tint?: [number, number, number];
  /** Near and far version: lists of [kind, first vertex, vertices, first index, indices]. */
  lod: [number, number, number, number, number][][];
}
export interface CityMeta {
  parts: PartInfo[];
  lm: [number, number];
  /** Lightmap position of the ground: u = [0] + x [1], v = [2] + z [3]. */
  ground: [number, number, number, number];
  atlas: [number, number];
  layers: { id: string; size: number; avg: [number, number, number] }[];
  lamps: [number, number, number, number][];
  keys: number[];
  half: number;
  chunk: number;
  /** Panels that can be blown away: [instance, breach id]. */
  dyn: [number, number][];
}
interface LightMeta {
  max: number[];
  n: number;
  ys: number[];
  points: number;
}

/** Leaves that the level pipeline left standing open are this much narrower than the doors of closed houses. DoorView draws all doors that can be opened. */
const OPEN_LEAF = 0.86;
export const CHUNKS = 8;
export const CHUNK = (CORE_HALF * 2) / CHUNKS;
export const CHANNELS = 6;
/** 0 = tiling materials, 1 = props with their own texture tile, 2 = leaves. */
export type Kind = 0 | 1 | 2;

export interface MeshData {
  kind: Kind;
  pos: Int16Array;
  nor: Int8Array;
  uv: Float32Array;
  mat: Uint8Array;
  tint: Uint8Array;
  l0: Uint8Array;
  l1: Uint8Array;
  idx: Uint32Array;
}

export class City {
  readonly meta: CityMeta;
  readonly lightMax: number[];
  private readonly a: Record<string, Num>;
  private readonly cubes: Uint8Array;
  private readonly loose: Uint8Array;
  private readonly grid: Uint8Array;
  private readonly gridN: number;
  private readonly gridY: number[];
  private readonly dec: Float32Array;
  private readonly tmp = new Float64Array(CHANNELS);
  private readonly cube = new Float64Array(CHANNELS * 6);
  private readonly dyn: ReadonlySet<number>;
  /** Library parts that are not drawn, because something that moves stands in their place. */
  readonly skip = new Set<string>();

  constructor(geo: Pack<CityMeta>, light: Pack<LightMeta>) {
    this.meta = geo.meta;
    if (geo.meta.half !== CORE_HALF) throw new Error(`The baked village is ${geo.meta.half * 2} m wide, config.json asks for ${CORE_HALF * 2} m. Run the level pipeline again.`);
    this.dyn = new Set(geo.meta.dyn.map((d) => d[0]));
    this.a = geo.a;
    this.cubes = light.a.cubes as Uint8Array;
    this.loose = light.a.loose as Uint8Array;
    this.grid = light.a.grid as Uint8Array;
    this.gridN = light.meta.n;
    this.gridY = light.meta.ys;
    this.lightMax = light.meta.max;
    this.dec = new Float32Array(CHANNELS * 256);
    for (let c = 0; c < CHANNELS; c++) for (let i = 0; i < 256; i++) this.dec[c * 256 + i] = (i / 255) ** 2 * light.meta.max[c]!;
  }

  static origin(chunk: number): [number, number, number] {
    return [-CORE_HALF + CHUNK * ((chunk % CHUNKS) + 0.5), 0, -CORE_HALF + CHUNK * (Math.floor(chunk / CHUNKS) + 0.5)];
  }

  /** Walls, floors and roofs of one chunk, lit by the lightmap. */
  surfaces(chunk: number): THREE.BufferGeometry | null {
    const { a } = this;
    const vs = a.b_vs!;
    const ts = a.b_ts!;
    const v0 = vs[chunk]!;
    const v1 = vs[chunk + 1]!;
    const n = v1 - v0;
    if (!n) return null;
    const g = new THREE.BufferGeometry();
    const pad = (src: Num, out: Int16Array | Int8Array | Uint8Array): typeof out => {
      for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) out[i * 4 + k] = src[(v0 + i) * 3 + k]!;
      return out;
    };
    g.setAttribute('position', new THREE.BufferAttribute(pad(a.b_pos!, new Int16Array(n * 4)), 4));
    g.setAttribute('normal', new THREE.BufferAttribute(pad(a.b_nor!, new Int8Array(n * 4)), 4, true));
    g.setAttribute('uv', new THREE.BufferAttribute((a.b_uv as Float32Array).slice(v0 * 2, v1 * 2), 2));
    g.setAttribute('aMat', new THREE.BufferAttribute((a.b_lay as Uint8Array).slice(v0 * 4, v1 * 4), 4));
    g.setAttribute('aTint', new THREE.BufferAttribute(pad(a.b_tint!, new Uint8Array(n * 4)), 4, true));
    g.setAttribute('aLm', new THREE.BufferAttribute((a.b_lm as Uint16Array).slice(v0 * 2, v1 * 2), 2, true));
    g.setIndex(new THREE.BufferAttribute((a.b_idx as Uint16Array).slice(ts[chunk]!, ts[chunk + 1]!), 1));
    bounds(g);
    return g;
  }

  ground(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.a.g_pos as Float32Array, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.a.g_nor as Int8Array, 3, true));
    g.setAttribute('aLm', new THREE.BufferAttribute(this.a.g_lm as Float32Array, 2));
    g.setIndex(new THREE.BufferAttribute(this.a.g_idx as Uint32Array, 1));
    g.computeBoundingSphere();
    return g;
  }

  /** Everything else in one chunk. The far version leaves out small parts and uses the simple meshes. */
  parts(chunk: number, far: boolean): MeshData[] {
    return this.build(chunk, far, this.a.i_chunk![chunk]!, this.a.i_chunk![chunk + 1]!, false);
  }

  /** One placed part by itself, relative to the centre of its chunk. */
  single(i: number): { chunk: number; data: MeshData[] } {
    let chunk = 0;
    while (this.a.i_chunk![chunk + 1]! <= i) chunk++;
    return { chunk, data: this.build(chunk, false, i, i + 1, true) };
  }

  /** Mesh of a library part in its own axes, in millimetres. */
  part(name: string, lod: 0 | 1): MeshData[] {
    const p = this.meta.parts.find((q) => q.n === name);
    if (!p) throw new Error(`Unknown part: ${name}`);
    const { a } = this;
    const t = p.tint ?? [1, 1, 1];
    return (lod && p.lod[1]!.length ? p.lod[1]! : p.lod[0]!).map(([kind, v0, vn, t0, tn]) => {
      const m: MeshData = { kind: kind as Kind, pos: new Int16Array(vn * 4), nor: new Int8Array(vn * 4), uv: new Float32Array(vn * 2), mat: new Uint8Array(kind === 0 ? vn * 4 : 0), tint: new Uint8Array(vn * 4), l0: new Uint8Array(0), l1: new Uint8Array(0), idx: new Uint32Array(tn) };
      for (let v = 0; v < vn; v++) {
        const s = v0 + v;
        for (let k = 0; k < 3; k++) {
          m.pos[v * 4 + k] = Math.round((a.p_pos![s * 3 + k]! / 2048) * 1000);
          m.nor[v * 4 + k] = a.p_nor![s * 3 + k]!;
          m.tint[v * 4 + k] = Math.min(255, a.p_tint![s * 3 + k]! * t[k]!);
        }
        for (let k = 0; k < 2; k++) m.uv[v * 2 + k] = kind === 0 ? a.p_uv![s * 2 + k]! / 1024 : (a.p_uv![s * 2 + k]! & 65535) / 65535;
        if (kind === 0) for (let k = 0; k < 4; k++) m.mat[v * 4 + k] = a.p_lay![s * 4 + k]!;
      }
      for (let k = 0; k < tn; k++) m.idx[k] = a.p_idx![t0 + k]!;
      return m;
    });
  }

  private build(chunk: number, far: boolean, i0: number, i1: number, alone: boolean): MeshData[] {
    const { a } = this;
    const list = this.meta.parts;
    const nv = [0, 0, 0];
    const ni = [0, 0, 0];
    const use: number[] = [];
    const size = (p: PartInfo, i: number): number => {
      const s = a.i_scale!;
      return Math.max((p.hi[0] - p.lo[0]) * s[i * 3]!, (p.hi[1] - p.lo[1]) * s[i * 3 + 1]!, (p.hi[2] - p.lo[2]) * s[i * 3 + 2]!);
    };
    for (let i = i0; i < i1; i++) {
      const p = list[a.i_part![i]!]!;
      if ((far && (p.fine || size(p, i) < 0.75)) || (!alone && this.dyn.has(i)) || this.skip.has(p.n) || (p.n.startsWith('door_') && Math.abs(a.i_scale![i * 3]! - OPEN_LEAF) < 0.002)) continue;
      const lod = far && p.lod[1]!.length ? p.lod[1]! : p.lod[0]!;
      use.push(i);
      for (const [k, , v, , t] of lod) {
        nv[k]! += v;
        ni[k]! += t;
      }
    }
    // Loose geometry of the chunk belongs to the tiling materials.
    const lv0 = a.l_vs![chunk]!;
    const lvn = alone ? 0 : a.l_vs![chunk + 1]! - lv0;
    const lt0 = a.l_ts![chunk]!;
    const ltn = alone ? 0 : a.l_ts![chunk + 1]! - lt0;
    nv[0]! += lvn;
    ni[0]! += ltn;
    const out: MeshData[] = ([0, 1, 2] as Kind[]).map((kind) => ({
      kind, pos: new Int16Array(nv[kind]! * 4), nor: new Int8Array(nv[kind]! * 4), uv: new Float32Array(nv[kind]! * 2), mat: new Uint8Array(kind === 0 ? nv[kind]! * 4 : 0),
      tint: new Uint8Array(nv[kind]! * 4), l0: new Uint8Array(nv[kind]! * 4), l1: new Uint8Array(nv[kind]! * 4), idx: new Uint32Array(ni[kind]!),
    }));
    const ov = [0, 0, 0];
    const oi = [0, 0, 0];
    {
      const o = out[0]!;
      for (let v = 0; v < lvn; v++) {
        const s = lv0 + v;
        for (let k = 0; k < 3; k++) {
          o.pos[v * 4 + k] = a.l_pos![s * 3 + k]!;
          o.nor[v * 4 + k] = a.l_nor![s * 3 + k]!;
          o.tint[v * 4 + k] = a.l_tint![s * 3 + k]!;
        }
        o.uv[v * 2] = a.l_uv![s * 2]!;
        o.uv[v * 2 + 1] = a.l_uv![s * 2 + 1]!;
        for (let k = 0; k < 4; k++) o.mat[v * 4 + k] = a.l_lay![s * 4 + k]!;
        const q = a.l_src![s]! * CHANNELS;
        for (let k = 0; k < 4; k++) o.l0[v * 4 + k] = this.loose[q + k]!;
        o.l1[v * 4] = this.loose[q + 4]!;
        o.l1[v * 4 + 1] = this.loose[q + 5]!;
        o.l1[v * 4 + 2] = 255;
      }
      for (let t = 0; t < ltn; t++) o.idx[t] = a.l_idx![lt0 + t]!;
      ov[0] = lvn;
      oi[0] = ltn;
    }
    const org = City.origin(chunk);
    for (const i of use) {
      const p = list[a.i_part![i]!]!;
      const lod = far && p.lod[1]!.length ? p.lod[1]! : p.lod[0]!;
      const x = a.i_pos![i * 3]! - org[0];
      const y = a.i_pos![i * 3 + 1]!;
      const z = a.i_pos![i * 3 + 2]! - org[2];
      const d = Math.PI / 18000;
      const ca = Math.cos(a.i_rot![i * 3]! * d), sa = Math.sin(a.i_rot![i * 3]! * d);
      const cb = Math.cos(a.i_rot![i * 3 + 1]! * d), sb = Math.sin(a.i_rot![i * 3 + 1]! * d);
      const cc = Math.cos(a.i_rot![i * 3 + 2]! * d), sc = Math.sin(a.i_rot![i * 3 + 2]! * d);
      // Ry * Rx * Rz
      const r00 = ca * cc + sa * sb * sc, r01 = -ca * sc + sa * sb * cc, r02 = sa * cb;
      const r10 = cb * sc, r11 = cb * cc, r12 = -sb;
      const r20 = -sa * cc + ca * sb * sc, r21 = sa * sc + ca * sb * cc, r22 = ca * cb;
      const sx = a.i_scale![i * 3]!, sy = a.i_scale![i * 3 + 1]!, sz = a.i_scale![i * 3 + 2]!;
      const pt = p.tint;
      const tr = (a.i_tint![i * 3]! / 127.5) * (pt ? pt[0] : 1), tg = (a.i_tint![i * 3 + 1]! / 127.5) * (pt ? pt[1] : 1), tb = (a.i_tint![i * 3 + 2]! / 127.5) * (pt ? pt[2] : 1);
      const single = a.i_count![i * 3]! * a.i_count![i * 3 + 1]! * a.i_count![i * 3 + 2]! === 1;
      if (single) this.loadCube(a.i_first![i]!);
      for (const [kind, v0, vn, t0, tn] of lod) {
        const o = out[kind]!;
        const base = ov[kind]!;
        for (let v = 0; v < vn; v++) {
          const s = (v0 + v) * 3;
          const w = base + v;
          const px = (a.p_pos![s]! / 2048) * sx, py = (a.p_pos![s + 1]! / 2048) * sy, pz = (a.p_pos![s + 2]! / 2048) * sz;
          let nx = a.p_nor![s]! / sx, ny = a.p_nor![s + 1]! / sy, nz = a.p_nor![s + 2]! / sz;
          const k = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
          nx *= k;
          ny *= k;
          nz *= k;
          const gx = r00 * nx + r01 * ny + r02 * nz, gy = r10 * nx + r11 * ny + r12 * nz, gz = r20 * nx + r21 * ny + r22 * nz;
          o.pos[w * 4] = Math.round((x + r00 * px + r01 * py + r02 * pz) * 1000);
          o.pos[w * 4 + 1] = Math.round((y + r10 * px + r11 * py + r12 * pz) * 1000);
          o.pos[w * 4 + 2] = Math.round((z + r20 * px + r21 * py + r22 * pz) * 1000);
          o.nor[w * 4] = gx * 127;
          o.nor[w * 4 + 1] = gy * 127;
          o.nor[w * 4 + 2] = gz * 127;
          const u = (v0 + v) * 2;
          if (kind === 0) {
            o.uv[w * 2] = a.p_uv![u]! / 1024;
            o.uv[w * 2 + 1] = a.p_uv![u + 1]! / 1024;
            for (let c = 0; c < 4; c++) o.mat[w * 4 + c] = a.p_lay![(v0 + v) * 4 + c]!;
          } else {
            o.uv[w * 2] = (a.p_uv![u]! & 65535) / 65535;
            o.uv[w * 2 + 1] = (a.p_uv![u + 1]! & 65535) / 65535;
          }
          o.tint[w * 4] = Math.min(255, a.p_tint![s]! * tr);
          o.tint[w * 4 + 1] = Math.min(255, a.p_tint![s + 1]! * tg);
          o.tint[w * 4 + 2] = Math.min(255, a.p_tint![s + 2]! * tb);
          if (!single) this.blendCubes(i, px, py, pz);
          this.faceLight(gx, gy, gz);
          const t = this.tmp;
          for (let c = 0; c < 4; c++) o.l0[w * 4 + c] = this.enc(c, t[c]!);
          o.l1[w * 4] = this.enc(4, t[4]!);
          o.l1[w * 4 + 1] = this.enc(5, t[5]!);
          o.l1[w * 4 + 2] = a.p_lay![(v0 + v) * 4 + 3]!;
        }
        const e = oi[kind]!;
        // Mirrored parts need the other winding.
        const flip = sx * sy * sz < 0;
        for (let t = 0; t < tn; t += 3) {
          o.idx[e + t] = base + a.p_idx![t0 + t]!;
          o.idx[e + t + 1] = base + a.p_idx![t0 + t + (flip ? 2 : 1)]!;
          o.idx[e + t + 2] = base + a.p_idx![t0 + t + (flip ? 1 : 2)]!;
        }
        ov[kind] = base + vn;
        oi[kind] = e + tn;
      }
    }
    return out.filter((o) => o.idx.length > 0);
  }

  private enc(c: number, v: number): number {
    return Math.min(255, Math.sqrt(v / this.lightMax[c]!) * 255 + 0.5);
  }

  private loadCube(point: number): void {
    const o = point * CHANNELS * 6;
    for (let f = 0; f < 6; f++) for (let c = 0; c < CHANNELS; c++) this.cube[f * CHANNELS + c] = this.dec[c * 256 + this.cubes[o + f * CHANNELS + c]!]!;
  }

  private blendCubes(i: number, px: number, py: number, pz: number): void {
    const { a, cube } = this;
    const g = a.i_grid!;
    const n = [a.i_count![i * 3]!, a.i_count![i * 3 + 1]!, a.i_count![i * 3 + 2]!];
    const p = [px, py, pz];
    const lo = [0, 0, 0];
    const fr = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      if (n[k]! < 2) continue;
      const m = g[i * 6 + k]!;
      const q = Math.min(n[k]! - 1.001, Math.max(0, ((p[k]! - m) / (g[i * 6 + 3 + k]! - m)) * (n[k]! - 1)));
      lo[k] = Math.floor(q);
      fr[k] = q - lo[k]!;
    }
    cube.fill(0);
    const first = a.i_first![i]!;
    for (let j = 0; j < 8; j++) {
      const w = (j & 1 ? fr[0]! : 1 - fr[0]!) * (j & 2 ? fr[1]! : 1 - fr[1]!) * (j & 4 ? fr[2]! : 1 - fr[2]!);
      if (w <= 0) continue;
      const q = first + ((lo[0]! + (j & 1)) * n[1]! + lo[1]! + ((j >> 1) & 1)) * n[2]! + lo[2]! + (j >> 2);
      const o = q * CHANNELS * 6;
      for (let f = 0; f < 6; f++) for (let c = 0; c < CHANNELS; c++) cube[f * CHANNELS + c]! += w * this.dec[c * 256 + this.cubes[o + f * CHANNELS + c]!]!;
    }
  }

  private faceLight(x: number, y: number, z: number): void {
    const { cube, tmp } = this;
    const fx = (x > 0 ? 0 : 1) * CHANNELS, fy = (y > 0 ? 2 : 3) * CHANNELS, fz = (z > 0 ? 4 : 5) * CHANNELS;
    const wx = x * x, wy = y * y, wz = z * z;
    for (let c = 0; c < CHANNELS; c++) tmp[c] = cube[fx + c]! * wx + cube[fy + c]! * wy + cube[fz + c]! * wz;
  }

  /** Light cube that was measured for the nearest placed part of this name, at a height above its foot. False when there is none within reach metres. */
  near(name: string, x: number, y: number, z: number, height: number, reach: number, out: Float32Array): boolean {
    const { a } = this;
    const kind = this.meta.parts.findIndex((p) => p.n === name);
    let best = -1;
    let bestD = reach;
    a.i_part!.forEach((p: number, i: number) => {
      if (p !== kind) return;
      const d = Math.hypot(a.i_pos![i * 3]! - x, a.i_pos![i * 3 + 1]! - y, a.i_pos![i * 3 + 2]! - z);
      if (d >= bestD) return;
      best = i;
      bestD = d;
    });
    if (best < 0) return false;
    this.blendCubes(best, 0, height, 0);
    out.set(this.cube);
    return true;
  }

  /** Light cube in free air for things that move: 6 directions x 6 channels, linear. */
  probe(x: number, y: number, z: number, out: Float32Array): void {
    const n = this.gridN;
    const ys = this.gridY;
    if (Math.max(Math.abs(x), Math.abs(z)) > CORE_HALF - 1) {
      openLight(out);
      return;
    }
    out.fill(0);
    const gx = Math.min(n - 1.001, Math.max(0, ((x + CORE_HALF) * n) / (2 * CORE_HALF) - 0.5));
    const gz = Math.min(n - 1.001, Math.max(0, ((z + CORE_HALF) * n) / (2 * CORE_HALF) - 0.5));
    let iy = 0;
    while (iy < ys.length - 2 && y > ys[iy + 1]!) iy++;
    const fy = Math.min(1, Math.max(0, (y - ys[iy]!) / (ys[iy + 1]! - ys[iy]!)));
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    let sum = 0;
    for (let j = 0; j < 8; j++) {
      const q = (((ix + (j & 1)) * ys.length + iy + ((j >> 1) & 1)) * n + iz + (j >> 2)) * CHANNELS * 6;
      // Points inside walls are black in every direction and must not count.
      let lit = 0;
      for (let f = 0; f < 6; f++) lit += this.grid[q + f * CHANNELS]!;
      if (lit < 6) continue;
      const w = (j & 1 ? gx - ix : 1 - gx + ix) * (j & 2 ? fy : 1 - fy) * (j & 4 ? gz - iz : 1 - gz + iz) + 1e-5;
      sum += w;
      for (let k = 0; k < CHANNELS * 6; k++) out[k]! += w * this.dec[(k % CHANNELS) * 256 + this.grid[q + k]!]!;
    }
    if (sum > 0) for (let k = 0; k < CHANNELS * 6; k++) out[k]! /= sum;
  }
}

/** Sine of the sun's height at the hours of the four baked sets. */
export const KEY_SIN = [0.326, 0.788, 0.788, 0.326] as const;
export const SAND_ALBEDO = 0.35;
/** Light in the open country: free sky above, sun and sky thrown back by the sand below. Same formula as openLight in materials.ts. */
function openLight(out: Float32Array): void {
  out.fill(0);
  for (let f = 0; f < 6; f++) {
    const up = f === 2 ? 1 : f === 3 ? 0 : 0.5;
    out[f * CHANNELS] = up + (1 - up) * SAND_ALBEDO;
    for (let k = 0; k < 4; k++) out[f * CHANNELS + 1 + k] = (1 - up) * SAND_ALBEDO * KEY_SIN[k]!;
  }
}

function bounds(g: THREE.BufferGeometry): void {
  const p = g.getAttribute('position');
  const b = new THREE.Box3();
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) b.expandByPoint(v.set(p.getX(i), p.getY(i), p.getZ(i)));
  g.boundingBox = b;
  g.boundingSphere = b.getBoundingSphere(new THREE.Sphere());
}

export function toGeometry(m: MeshData): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(m.pos, 4));
  g.setAttribute('normal', new THREE.BufferAttribute(m.nor, 4, true));
  g.setAttribute('uv', new THREE.BufferAttribute(m.uv, 2));
  if (m.kind === 0) g.setAttribute('aMat', new THREE.BufferAttribute(m.mat, 4));
  g.setAttribute('aTint', new THREE.BufferAttribute(m.tint, 4, true));
  if (m.l0.length) {
    g.setAttribute('aL0', new THREE.BufferAttribute(m.l0, 4, true));
    g.setAttribute('aL1', new THREE.BufferAttribute(m.l1, 4, true));
  }
  g.setIndex(new THREE.BufferAttribute(m.idx, 1));
  bounds(g);
  return g;
}
