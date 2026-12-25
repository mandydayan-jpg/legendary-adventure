import * as THREE from 'three';
import { DT } from '../../shared/core.ts';
import { poseAt } from '../../shared/drive.ts';
import { place } from '../../shared/fleet.ts';
import type { FlyKind, Flyer, GameEvent, GroundKind } from '../../shared/game.ts';
import { Game } from '../../shared/game.ts';
import { clamp, lerp } from '../../shared/math.ts';
import { BURN_SEC, SHAPES, STAGE } from '../../shared/vehicles.ts';
import type { Village } from '../../shared/village.ts';
import { MAT } from '../../shared/village.ts';
import type { Armoury, GunSet } from './armoury.ts';
import { placePart } from './armoury.ts';
import { BURST_SEC } from './air.ts';
import { CHANNELS } from './city.ts';
import type { Engine } from './engine.ts';
import { LAYER } from './engine.ts';
import type { Hole } from './marks.ts';
import { Marks } from './marks.ts';
import { probeTo } from './viewmodel.ts';

type V3 = readonly [number, number, number];
const rnd = (a: number, b: number): number => a + Math.random() * (b - a);
const blend = (a: V3, b: V3, k: number): V3 => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];

/** Share of the light that dust of each ground throws back, and that of soot, plaster and so on. */
const DUST: Readonly<Record<GroundKind, V3>> = { SAND: [0.52, 0.42, 0.29], DIRT: [0.4, 0.31, 0.22], ASPHALT: [0.3, 0.28, 0.26], CONCRETE: [0.46, 0.43, 0.39], TILE: [0.48, 0.45, 0.41], GRAVEL: [0.42, 0.37, 0.3] };
const SOOT: V3 = [0.075, 0.068, 0.062];
const POWDER: Readonly<Record<number, V3>> = {
  [MAT.PLASTER]: [0.66, 0.62, 0.54], [MAT.STONE]: [0.5, 0.47, 0.42], [MAT.SAND]: [0.52, 0.42, 0.29], [MAT.WOOD]: [0.36, 0.27, 0.18], [MAT.METAL]: [0.3, 0.29, 0.28], [MAT.CLOTH]: [0.4, 0.37, 0.32], [MAT.RUBBER]: [0.08, 0.08, 0.08], [MAT.GLASS]: [0.7, 0.72, 0.72],
};
const HOLE: Readonly<Partial<Record<number, { kind: Hole; r: number }>>> = { [MAT.PLASTER]: { kind: 'STONE', r: 0.062 }, [MAT.STONE]: { kind: 'STONE', r: 0.05 }, [MAT.SAND]: { kind: 'EARTH', r: 0.09 }, [MAT.METAL]: { kind: 'METAL', r: 0.026 }, [MAT.WOOD]: { kind: 'WOOD', r: 0.045 } };

/** What is seen of a blast. size: half the width of the burst in metres, light: brightness of the flash, the rest: how many of each, soot: radius of the mark. */
interface Look {
  size: number;
  light: number;
  sparks: number;
  bits: number;
  ring: number;
  jets: number;
  plume: number;
  soot: number;
}
const BLASTS: Readonly<Record<'FRAG' | 'HE' | 'ROCKET' | 'CHARGE', Look>> = {
  FRAG: { size: 2.5, light: 1, sparks: 70, bits: 26, ring: 16, jets: 8, plume: 10, soot: 1.55 },
  HE: { size: 2.1, light: 0.85, sparks: 54, bits: 20, ring: 13, jets: 7, plume: 8, soot: 1.2 },
  ROCKET: { size: 2.9, light: 1.2, sparks: 80, bits: 34, ring: 18, jets: 9, plume: 13, soot: 1.8 },
  CHARGE: { size: 1.9, light: 0.9, sparks: 40, bits: 10, ring: 14, jets: 1, plume: 8, soot: 0 },
};
/** A flat surface near a blast: how far it is, the place on it that is closest, and where it faces. */
interface Face {
  d: number;
  at: V3;
  n: V3;
}
const ROUND: readonly V3[] = [[0, -1, 0], [0, 1, 0], ...Array.from({ length: 8 }, (_, i): V3 => [Math.cos((i * Math.PI) / 4), 0, Math.sin((i * Math.PI) / 4)]), ...Array.from({ length: 4 }, (_, i): V3 => [Math.cos((i + 0.5) * (Math.PI / 2)) * 0.707, 0.707, Math.sin((i + 0.5) * (Math.PI / 2)) * 0.707])];

/** Pieces that are thrown about: earth, stone, blocks of a wall, steel of a door. The number is their place in the table of materials. */
const BIT = { EARTH: 9, STONE: 4, BLOCK: 6, STEEL: 20 } as const;
type Bit = keyof typeof BIT;
interface Piece {
  at: THREE.Vector3;
  v: THREE.Vector3;
  axis: THREE.Vector3;
  turn: number;
  spin: number;
  size: THREE.Vector3;
  t: number;
  life: number;
  rest: boolean;
}

/** Broken pieces that fly, bounce, come to rest and are gone after a while. */
class Bits {
  readonly group = new THREE.Group();
  private readonly sets: Record<Bit, { mesh: THREE.InstancedMesh; list: Piece[] }>;
  private readonly probe = Array.from({ length: 6 }, () => new THREE.Vector3());
  private readonly most: number;
  constructor(e: Engine, most: number) {
    this.most = most;
    const mat = e.mats.level(e.textures, false, 'PROBE', { uProbe: { value: this.probe } });
    this.sets = Object.fromEntries(Object.entries(BIT).map(([k, layer]) => {
      const mesh = new THREE.InstancedMesh(stone(layer, k === 'STEEL'), mat, most);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.count = 0;
      mesh.visible = false;
      mesh.layers.set(LAYER.NEAR);
      this.group.add(mesh);
      return [k, { mesh, list: [] }];
    })) as unknown as Record<Bit, { mesh: THREE.InstancedMesh; list: Piece[] }>;
  }
  add(kind: Bit, at: V3, v: V3, size: number, life: number): void {
    const { list } = this.sets[kind];
    if (list.length >= this.most) list.shift();
    const thin = kind === 'STEEL' ? 0.16 : rnd(0.5, 0.95);
    list.push({
      at: new THREE.Vector3(...at), v: new THREE.Vector3(...v), axis: new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize(), turn: rnd(0, 6), spin: rnd(6, 22),
      size: new THREE.Vector3(size * rnd(0.8, 1.3), size * thin, size * rnd(0.7, 1.1)), t: 0, life, rest: false,
    });
  }
  /** Light of the place where they fly. */
  light(cube: Float32Array, key: THREE.Vector4): void {
    probeTo(cube, key, this.probe, 1);
  }
  update(dt: number, g: Game): void {
    for (const { mesh, list } of Object.values(this.sets)) {
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i]!;
        p.t += dt;
        if (p.t > p.life) {
          list.splice(i, 1);
          continue;
        }
        if (p.rest) continue;
        p.v.y -= 9.8 * dt;
        p.v.multiplyScalar(Math.exp(-0.25 * dt));
        const l = p.v.length() * dt;
        if (l > 1e-5) {
          D.copy(p.v).normalize();
          const t = g.coll.raycast(p.at.x, p.at.y, p.at.z, D.x, D.y, D.z, l + 0.02);
          if (t < l + 0.02) {
            const { nx, ny, nz } = g.coll;
            p.at.addScaledVector(D, Math.max(0, t - 0.02));
            const into = p.v.x * nx + p.v.y * ny + p.v.z * nz;
            p.v.set(p.v.x * 0.55 - nx * into * 0.85, p.v.y * 0.55 - ny * into * 0.85, p.v.z * 0.55 - nz * into * 0.85);
            p.spin *= 0.5;
            if (ny > 0.6 && p.v.lengthSq() < 0.5) p.rest = true;
          } else p.at.addScaledVector(D, l);
        }
        p.turn += p.spin * dt;
      }
      list.forEach((p, i) => {
        Q.setFromAxisAngle(p.axis, p.turn);
        S.copy(p.size).multiplyScalar(clamp((p.life - p.t) / 0.6, 0.001, 1));
        mesh.setMatrixAt(i, M.compose(p.at, Q, S));
      });
      mesh.count = list.length;
      mesh.visible = list.length > 0;
      if (list.length) mesh.instanceMatrix.needsUpdate = true;
    }
  }
  prime(on: boolean): void {
    const { mesh } = this.sets.EARTH;
    mesh.setMatrixAt(0, M.makeScale(0, 0, 0));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.count = on ? 1 : 0;
    mesh.visible = on;
  }
  clear(): void {
    for (const s of Object.values(this.sets)) {
      s.list.length = s.mesh.count = 0;
      s.mesh.visible = false;
    }
  }
}
/** A broken lump with hard edges, about two units wide. */
function stone(layer: number, flat: boolean): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 0);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  // The same corner moves the same way in every face that has it.
  const r = (x: number, y: number, z: number): number => 0.72 + 0.5 * Math.abs(Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453 % 1);
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    const k = flat ? 1 : r(Math.round(x * 100), Math.round(y * 100), Math.round(z * 100));
    p.setXYZ(i, x * k, y * k, z * k);
    uv.set([x * 0.07 + z * 0.05, y * 0.07 - z * 0.03], i * 2);
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.computeVertexNormals();
  g.setAttribute('aMat', new THREE.BufferAttribute(new Uint8Array(p.count * 4).map((_, i) => (i % 4 < 2 ? layer : 0)), 4));
  g.setAttribute('aTint', new THREE.BufferAttribute(new Uint8Array(p.count * 4).fill(118), 4, true));
  return g;
}

const PART: Readonly<Partial<Record<FlyKind | 'CHARGE', string>>> = { FRAG: 'FRAG', SMOKE: 'SMOKE', STUN: 'STUN', HE: 'R40_HE', SHELL_SMOKE: 'R40_SMOKE', ILLUM: 'R40_ILLUM', CHARGE: 'CHARGE' };
/** One thing from the set of equipment, placed somewhere in the world. */
interface Thing {
  group: THREE.Group;
  part: string;
  probe: THREE.Vector3[];
  /** What it shows right now, 0 = free. */
  id: number;
  used: boolean;
  last: THREE.Vector3;
  axis: THREE.Vector3;
  turn: number;
  /** 0 = tumbling, 1 = lies on its side. */
  lies: number;
  /** Metres since the last puff behind it. */
  gone: number;
}

/** Everything that blasts, shots, grenades and fires leave in the air and on the ground. It follows the rules and changes nothing about them. */
export class Effects {
  readonly marks: Marks;
  private readonly bits: Bits;
  private readonly things: Thing[] = [];
  private set: GunSet | null = null;
  private readonly e: Engine;
  private readonly g: Game;
  private readonly v: Village;
  /** Share of the puffs, sparks and pieces that this device draws. */
  private readonly share: number;
  private readonly cube = new Float32Array(CHANNELS * 6);
  private readonly before = new Map<number, V3>();
  /** Puffs that are due for each cloud of smoke and each vehicle. */
  private readonly due = new Map<string, number>();
  private fireAt = 0;
  private priming = false;

  constructor(e: Engine, g: Game, v: Village, store: Armoury) {
    this.e = e;
    this.g = g;
    this.v = v;
    this.share = [0.5, 0.75, 1][e.q.tier]!;
    this.marks = new Marks(e, v);
    this.bits = new Bits(e, [24, 48, 90][e.q.tier]!);
    e.scene.add(this.bits.group);
    void store.set('gear').then((s) => (this.set = s));
  }

  // ---------------------------------------------------------------- surroundings
  /** Light around a place, as puffs and marks need it: sky, sun thrown back by the surroundings, lamps. */
  private lightAt(x: number, y: number, z: number): V3 {
    const { cube, e } = this;
    e.city.probe(x, y, z, cube);
    const key = e.mats.shared.uKey!.value as THREE.Vector4;
    let [sky, sun, lamp] = [0, 0, 0];
    for (let f = 0; f < 6; f++) {
      const o = f * CHANNELS;
      sky += cube[o]!;
      sun += cube[o + 1]! * key.x + cube[o + 2]! * key.y + cube[o + 3]! * key.z + cube[o + 4]! * key.w;
      lamp += cube[o + 5]!;
    }
    return [Math.min(1.2, sky / 4.05), sun / 3, lamp / 6];
  }
  /** The same for something wide: the best of the places around it, because its middle may be inside a wall. */
  private around(x: number, y: number, z: number, by: number): V3 {
    let best: V3 = [0, 0, 0];
    for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const q = this.lightAt(x + dx * by, y, z + dz * by);
      if (q[0] + q[1] + q[2] > best[0] + best[1] + best[2]) best = q;
    }
    return best;
  }
  /** Flat surfaces around a place, each one once. */
  private faces(x: number, y: number, z: number, reach: number): Face[] {
    const c = this.g.coll;
    const out: Face[] = [];
    for (const [dx, dy, dz] of ROUND) {
      const t = c.raycast(x, y, z, dx, dy, dz, reach * 1.4);
      if (t >= reach * 1.4 || !this.marks.takes(c.hitBox)) continue;
      const n: V3 = [c.nx, c.ny, c.nz];
      const d = -(dx * n[0] + dy * n[1] + dz * n[2]) * t;
      if (d > reach || d < 0 || out.some((f) => f.n[0] * n[0] + f.n[1] * n[1] + f.n[2] * n[2] > 0.9 && Math.abs(f.d - d) < 0.12)) continue;
      out.push({ d, at: [x - n[0] * d, y - n[1] * d, z - n[2] * d], n });
    }
    return out;
  }
  private free(x: number, y: number, z: number, d: V3, most: number): number {
    return this.g.coll.raycast(x, y, z, d[0], d[1], d[2], most);
  }

  // ---------------------------------------------------------------- what happened
  on(q: GameEvent): void {
    switch (q.t) {
      case 'boom':
        if (q.kind === 'STUN') this.bang(q.x, q.y, q.z);
        else if (q.kind === 'FRAG' || q.kind === 'HE' || q.kind === 'ROCKET' || q.kind === 'CHARGE') this.blast(BLASTS[q.kind], q.x, q.y, q.z);
        break;
      case 'impact':
        this.impact(q);
        break;
      case 'breach':
        this.breach(q.id);
        break;
      case 'bounce':
        if (q.v > 2.5) this.puffs(1, q.x, q.y, q.z, [0, 0.5, 0], DUST[this.g.ground(q.x, q.z, q.y)], 0.05, 0.32, 0.6, 0.4);
        break;
      case 'beep':
        this.blink(q.charge, q.last);
        break;
      case 'launch':
        if (q.kind !== 'ROCKET') this.puffs(4, q.x, q.y, q.z, [0, 0.4, 0], [0.55, 0.54, 0.52], 0.06, 0.5, 0.9, 0.35);
        break;
      default:
        break;
    }
  }

  /** The small lamp of a charge lights up. By day only the lamp itself is seen, at night also a little of the wall. */
  private blink(charge: number, last: boolean): void {
    const t = this.things.find((q) => q.id === -1 - charge);
    if (!t) return;
    D.set(...LAMP).applyEuler(t.group.rotation).add(t.group.position);
    this.e.air.spark({ x: D.x, y: D.y, z: D.z, vx: 0, vy: 0, vz: 0, life: last ? 0.16 : 0.12, glow: last ? 26 : 14, wide: 0.011, free: 1, floor: 0, lamp: true });
    D.set(LAMP[0], LAMP[1], LAMP[2] + 0.12).applyEuler(t.group.rotation).add(t.group.position);
    this.e.flash(D.x, D.y, D.z, [1, 0.07, 0.04], last ? 0.2 : 0.1, 2.2, 0.12);
  }

  /** A few soft puffs that spread from one place. */
  private puffs(n: number, x: number, y: number, z: number, v: V3, color: V3, r0: number, r1: number, life: number, a: number): void {
    const light = this.lightAt(x, y + 0.2, z);
    for (let i = 0; i < n; i++) {
      const s = n > 1 ? 0.35 : 0.1;
      this.e.air.add({ x, y, z, vx: v[0] + rnd(-s, s), vy: v[1] + rnd(-s, s) * 0.6, vz: v[2] + rnd(-s, s), r0, r1: r1 * rnd(0.8, 1.2), life: life * rnd(0.8, 1.25), color, a, drag: 3, worn: 0.8, light });
    }
  }

  /**
   * A blast in stages: a white flash, a ball of fire that opens within a tenth of a second and turns to smoke, sparks and earth that are thrown out,
   * dust that races over the ground, and a column that stays for a few seconds and drifts away with the wind.
   */
  private blast(b: Look, x: number, y: number, z: number): void {
    const { e, g, marks, share } = this;
    const { air } = e;
    const floor = g.coll.ground(x, y, z, 0.1);
    const low = y - floor < 0.9;
    const roof = this.free(x, y + 0.2, z, [0, 1, 0], 14);
    const faces = this.faces(x, y + 0.1, z, 2.6);
    const light = this.lightAt(x, y + 0.7, z);
    const dust = DUST[g.ground(x, z, floor)];
    const dark = blend(SOOT, dust, 0.3);
    // Everything is thrown away from the walls around it.
    const away: [number, number, number] = [0, 0, 0];
    for (const f of faces) for (let i = 0; i < 3; i++) away[i] = away[i]! + f.n[i]! * (1 - f.d / 2.6);
    const dir = (up0: number, up1: number): V3 => {
      const a = rnd(0, Math.PI * 2);
      const up = rnd(up0, up1);
      const c = Math.sqrt(1 - up * up);
      const d = [Math.cos(a) * c + away[0] * 0.8, up + (low ? 0 : away[1] * 0.8), Math.sin(a) * c + away[2] * 0.8];
      const l = Math.hypot(d[0]!, d[1]!, d[2]!) || 1;
      return [d[0]! / l, d[1]! / l, d[2]! / l];
    };
    const count = (n: number): number => Math.max(1, Math.round(n * share));

    e.flash(x + away[0] * 0.4, y + 0.5, z + away[2] * 0.4, [1, 0.86, 0.62], 460 * b.light, 48, 0.12);
    e.flash(x + away[0] * 0.6, y + 1, z + away[2] * 0.6, [1, 0.4, 0.11], 120 * b.light, 24, 0.55);

    if (low) {
      const r = b.size;
      for (const [k, off, delay] of [[1, 0, 0], [0.8, 0.45, 0.02]] as const) {
        const a = rnd(0, Math.PI * 2);
        air.add({ burst: true, x: x + Math.cos(a) * off, y: floor + r * k * 0.98, z: z + Math.sin(a) * off, r0: r * k, r1: r * k * 1.08, life: BURST_SEC * rnd(0.95, 1.1), color: dark, a: 1, fadeIn: 0.001, heat: 1, cool: 0.5, drag: 0.4, wind: 0.5, worn: 0.3, delay, light });
      }
    }
    // Hot gas around it. On a wall or in the air it is the whole ball of fire.
    for (let i = 0, n = count(low ? 5 : 13); i < n; i++) {
      const d = dir(low ? 0.1 : -0.4, 0.95);
      const v = rnd(3, low ? 8 : 12);
      air.add({ x: x + d[0] * 0.2, y: y + 0.1 + d[1] * 0.2, z: z + d[2] * 0.2, vx: d[0] * v, vy: d[1] * v, vz: d[2] * v, r0: 0.25 * b.size * 0.4, r1: b.size * rnd(0.3, 0.52), life: rnd(0.9, 1.7), color: dark, a: 0.95, fadeIn: 0.004, heat: rnd(0.95, 1.25), cool: rnd(0.12, 0.3), drag: 5, rise: 0.7, worn: 0.6, light });
    }
    for (let i = 0, n = count(b.sparks); i < n; i++) {
      const d = dir(0.02, 0.96);
      const v = rnd(11, 46);
      air.spark({ x: x + d[0] * 0.15, y: y + 0.08, z: z + d[2] * 0.15, vx: d[0] * v, vy: d[1] * v, vz: d[2] * v, life: rnd(0.2, 0.85), glow: rnd(1, 3.4), wide: rnd(0.008, 0.021), free: this.free(x, y + 0.08, z, d, 30), floor });
    }
    // Embers that sail down slowly.
    for (let i = 0, n = count(b.sparks * 0.22); i < n; i++) {
      const d = dir(0.3, 0.95);
      const v = rnd(2, 8);
      air.spark({ x: x + d[0] * 0.3, y: y + 0.2, z: z + d[2] * 0.3, vx: d[0] * v, vy: d[1] * v + 1, vz: d[2] * v, life: rnd(0.9, 1.9), glow: rnd(0.5, 1), wide: rnd(0.005, 0.01), free: this.free(x, y + 0.2, z, d, 12), floor, delay: 0.05 });
    }
    // Earth that is thrown up and pulls trails of dust behind it.
    const clods = blend(dust, SOOT, 0.35);
    for (let j = 0, n = count(b.jets); j < n; j++) {
      const d = dir(0.45, 0.96);
      const room = this.free(x, y + 0.1, z, d, 6);
      const s = rnd(0.75, 1.15) * (b.size / 2.5);
      for (let i = 0; i < 4; i++) {
        const v = Math.min((16 - i * 3) * s, room * 2.6);
        air.add({ x: x + d[0] * 0.25, y: y + d[1] * 0.25, z: z + d[2] * 0.25, vx: d[0] * v, vy: d[1] * v, vz: d[2] * v, r0: 0.1 + i * 0.04, r1: rnd(0.4, 0.75) * s, life: rnd(0.8, 1.5), color: clods, a: 0.9, fadeIn: 0.01, drag: 2.8, rise: -0.7, delay: i * 0.018, worn: 0.95, light });
      }
    }
    if (low)
      for (let j = 0, n = count(b.ring); j < n; j++) {
        const a = ((j + rnd(-0.3, 0.3)) / n) * Math.PI * 2;
        const d: V3 = [Math.cos(a), 0, Math.sin(a)];
        const v = Math.min(14 * rnd(0.75, 1.15), this.free(x, floor + 0.35, z, d, 8) * 2.7);
        air.add({ x: x + d[0] * 0.35, y: floor + 0.2, z: z + d[2] * 0.35, vx: d[0] * v, vy: rnd(0.2, 1), vz: d[2] * v, r0: 0.28, r1: rnd(0.9, 1.6) * (b.size / 2.5), life: rnd(1.4, 2.8), color: dust, a: rnd(0.42, 0.62), drag: 3, rise: 0.2, worn: 0.8, light });
      }
    for (let j = 0, n = count(b.plume); j < n; j++) {
      const up = Math.min(rnd(0.5, 2.7), Math.max(0.3, roof - 0.5));
      air.add({
        x: x + rnd(-0.7, 0.7), y: floor + up, z: z + rnd(-0.7, 0.7), vx: rnd(-0.4, 0.4), vz: rnd(-0.4, 0.4), rise: roof < 4 ? 0.05 : rnd(0.4, 1.1), r0: rnd(0.55, 0.9), r1: roof < 4 ? rnd(1.2, 1.7) : rnd(1.7, 2.8),
        life: rnd(4, 7.5), fadeIn: 0.6, delay: rnd(0.25, 0.9), color: blend(dark, dust, rnd(0.25, 0.75)), a: rnd(0.3, 0.46), drag: 0.9, worn: 0.9, light,
      });
    }
    this.bits.light(this.cube, e.mats.shared.uKey!.value as THREE.Vector4);
    for (let i = 0, n = count(b.bits); i < n; i++) {
      const d = dir(0.35, 0.97);
      const v = rnd(3, 13);
      this.bits.add(Math.random() < 0.7 ? 'EARTH' : 'STONE', [x + d[0] * 0.1, Math.max(y, floor + 0.05), z + d[2] * 0.1], [d[0] * v, d[1] * v, d[2] * v], 0.012 + 0.035 * Math.random() ** 2, rnd(5, 9));
    }
    if (b.soot) for (const f of faces) if (f.d < b.soot * 0.92) marks.scorch(f.at, f.n, b.soot * Math.sqrt(1 - (f.d / b.soot) ** 2) * rnd(0.95, 1.1), clamp(1.2 - f.d / b.soot, 0.3, 1), light);
  }

  /** Stun grenade: only light, sparks and a little white smoke. */
  private bang(x: number, y: number, z: number): void {
    const { e, g, share } = this;
    const floor = g.coll.ground(x, y, z, 0.1);
    const light = this.lightAt(x, y + 0.4, z);
    e.flash(x, y + 0.4, z, [1, 0.98, 0.94], 760, 50, 0.1);
    e.flash(x, y + 0.6, z, [0.85, 0.92, 1], 60, 20, 0.35);
    for (let i = 0, n = Math.round(12 * share); i < n; i++) {
      const a = rnd(0, Math.PI * 2);
      const v = rnd(1.5, 6);
      e.air.add({ x, y: y + 0.05, z, vx: Math.cos(a) * v, vy: rnd(0.5, 4), vz: Math.sin(a) * v, r0: 0.12, r1: rnd(0.6, 1.1), life: rnd(0.9, 2.2), color: [0.7, 0.7, 0.69], a: 0.6, heat: i < 4 ? 1.5 : 0, cool: 0.08, drag: 3.6, rise: 0.4, worn: 0.8, light });
    }
    for (let i = 0, n = Math.round(46 * share); i < n; i++) {
      const a = rnd(0, Math.PI * 2);
      const up = rnd(0.05, 1);
      const c = Math.sqrt(1 - up * up);
      const v = rnd(6, 24);
      const d: V3 = [Math.cos(a) * c, up, Math.sin(a) * c];
      e.air.spark({ x, y: y + 0.05, z, vx: d[0] * v, vy: d[1] * v, vz: d[2] * v, life: rnd(0.15, 0.6), glow: rnd(2, 4.5), wide: rnd(0.006, 0.014), free: this.free(x, y + 0.05, z, d, 14), floor });
    }
    const down = this.faces(x, y + 0.05, z, 0.4);
    for (const f of down) this.marks.scorch(f.at, f.n, 0.32, 0.6, light);
  }

  /** A round goes into something: powder, sparks from steel, and a hole that stays. */
  private impact(q: Extract<GameEvent, { t: 'impact' }>): void {
    const { e, g } = this;
    const far = e.camera.position.distanceTo(D.set(q.x, q.y, q.z));
    const nor: V3 = [q.nx, q.ny, q.nz];
    const at: V3 = [q.x + q.nx * 0.02, q.y + q.ny * 0.02, q.z + q.nz * 0.02];
    const light = this.lightAt(q.x + q.nx * 0.25, q.y + q.ny * 0.25, q.z + q.nz * 0.25);
    const { air } = e;
    // The rules only know that it is the ground, the eye sees asphalt or sand.
    const floor = q.mat === MAT.SAND && q.ny > 0.5 ? g.ground(q.x, q.z, q.y) : null;
    const hard = floor === 'ASPHALT' || floor === 'CONCRETE' || floor === 'TILE';
    const color = floor ? DUST[floor] : (POWDER[q.mat] ?? POWDER[MAT.STONE]!);
    const steel = q.mat === MAT.METAL;
    const big = far > 60 ? 1.7 : 1;
    if (!steel)
      for (let i = 0, n = Math.max(1, Math.round((far > 60 ? 2 : 4) * this.share)); i < n; i++) {
        const v = rnd(0.8, q.mat === MAT.SAND && !hard ? 4.5 : 3.4);
        const s = 0.5 * v;
        air.add({ x: at[0], y: at[1], z: at[2], vx: nor[0] * v + rnd(-s, s), vy: nor[1] * v + rnd(-s, s) * 0.7 + 0.3, vz: nor[2] * v + rnd(-s, s), r0: 0.035 * big, r1: rnd(0.2, 0.42) * big, life: rnd(0.45, 1), color, a: 0.62, fadeIn: 0.015, drag: 4.5, rise: q.mat === MAT.SAND && !hard ? -0.3 : 0.05, worn: 0.9, light });
      }
    const sparks = steel ? 9 : q.mat === MAT.STONE || hard ? 3 : 0;
    if (far < 90)
      for (let i = 0, n = Math.round(sparks * this.share); i < n; i++) {
        const v = rnd(3, 13);
        const d: V3 = [nor[0] + rnd(-0.8, 0.8), nor[1] + rnd(-0.6, 0.9), nor[2] + rnd(-0.8, 0.8)];
        air.spark({ x: at[0], y: at[1], z: at[2], vx: d[0] * v, vy: d[1] * v, vz: d[2] * v, life: rnd(0.08, 0.35), glow: rnd(0.7, 2), wide: 0.005, free: 6, floor: g.coll.ground(at[0], at[1], at[2], 0.05) });
      }
    const hole = HOLE[hard ? MAT.STONE : q.mat];
    if (!hole || far > 120) return;
    const r = hole.r * rnd(0.85, 1.25) * (q.weapon === 'MAG' ? 1.3 : 1);
    // At the edge of a wall there is only room for a smaller one.
    if (!this.marks.hole([q.x, q.y, q.z], nor, r, hole.kind, light)) this.marks.hole([q.x, q.y, q.z], nor, r * 0.5, hole.kind, light);
  }

  /** A wall or a locked door is blown open: its pieces fly and its dust pours out on both sides. */
  private breach(id: number): void {
    const { e, share } = this;
    const b = this.v.breaches[id]!;
    const { x0, x1, y0, y1, z0, z1 } = b.box;
    const mid: V3 = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
    const wide = Math.max(x1 - x0, z1 - z0) / 2;
    const wall = b.kind === 'WALL';
    const color = wall ? POWDER[MAT.STONE]! : blend(SOOT, [0.4, 0.36, 0.3], 0.5);
    this.lightAt(...mid);
    this.bits.light(this.cube, e.mats.shared.uKey!.value as THREE.Vector4);
    for (const s of [-1, 1]) {
      const n: V3 = [b.nx * s, 0, b.nz * s];
      const light = this.lightAt(mid[0] + n[0] * 0.8, mid[1], mid[2] + n[2] * 0.8);
      for (let i = 0, k = Math.round(13 * share); i < k; i++) {
        const v = rnd(2, 8);
        const u = rnd(-wide, wide);
        e.air.add({
          x: mid[0] + n[0] * 0.2 + b.nz * u, y: rnd(y0 + 0.2, y1 - 0.2), z: mid[2] + n[2] * 0.2 + b.nx * u, vx: n[0] * v + rnd(-1, 1), vy: rnd(-0.4, 1.4), vz: n[2] * v + rnd(-1, 1),
          r0: 0.3, r1: rnd(1, 1.9), life: rnd(2.2, 5.5), color, a: rnd(0.45, 0.7), drag: 2.6, rise: 0.12, wind: 0.5, worn: 0.85, light,
        });
      }
    }
    for (let i = 0, k = Math.round((wall ? 60 : 26) * share); i < k; i++) {
      const u = rnd(-wide, wide);
      // Most of it goes with the push, away from the charge.
      const s = Math.random() < 0.8 ? -1 : 1;
      const v = rnd(1, 6.5);
      this.bits.add(wall ? 'BLOCK' : 'STEEL', [mid[0] + b.nz * u, rnd(y0 + 0.1, y1 - 0.1), mid[2] + b.nx * u], [b.nx * s * v + rnd(-1.4, 1.4), rnd(-0.5, 3), b.nz * s * v + rnd(-1.4, 1.4)], (wall ? 0.03 : 0.025) + 0.085 * Math.random() ** 2, rnd(9, 16));
    }
  }

  // ---------------------------------------------------------------- once per picture
  /** Places of everything in flight before the rules move it. */
  keep(): void {
    this.before.clear();
    for (const p of this.g.flyers) this.before.set(p.id, [p.x, p.y, p.z]);
  }
  /** k: share of the last step that this picture shows. */
  update(dt: number, k: number): void {
    if (this.priming) return;
    this.fly(dt, k);
    this.bits.update(dt, this.g);
    this.clouds(dt);
    this.fires(dt);
  }
  /** Says how many times something that happens so often per second is due now. */
  private times(key: string, perSec: number, dt: number): number {
    const n = (this.due.get(key) ?? Math.random()) + perSec * dt;
    this.due.set(key, n % 1);
    return Math.floor(n);
  }

  /** Smoke grenades and smoke shells: a thick ball that hides, and curls of smoke around it. */
  private clouds(dt: number): void {
    const { e, g, share } = this;
    const eye = e.camera.position;
    const { balls } = e.air;
    balls.length = 0;
    const near = [...g.clouds].sort((a, b) => Math.hypot(a.x - eye.x, a.z - eye.z) - Math.hypot(b.x - eye.x, b.z - eye.z));
    for (const c of near) {
      const r = Game.cloudRadius(c);
      if (r < 0.2) continue;
      const light = this.around(c.x, c.y + r * 0.4, c.z, Math.min(1.5, r));
      // Smoke of a grenade is white, the dust of a wall that was blown open is not.
      const color: V3 = c.r > 3 ? [0.74, 0.74, 0.73] : [0.5, 0.46, 0.4];
      // Two metres of it hide everything, as the rules say.
      balls.push({ x: c.x, y: c.y, z: c.z, r, thick: 1.35, color, light });
      const floor = c.y - c.r * 0.32;
      const fresh = c.t < 2.4;
      for (let i = this.times(`c${c.id}`, (fresh ? 12 : 6) * share, dt); i > 0; i--) {
        const a = rnd(0, Math.PI * 2);
        const up = rnd(-0.25, 1);
        const s = Math.sqrt(1 - up * up);
        const d = r * rnd(0.55, 0.85);
        const spin = rnd(0.15, 0.5) * (c.id % 2 ? 1 : -1);
        e.air.add({
          x: c.x + Math.cos(a) * s * d, y: Math.max(floor + 0.3, c.y + up * d), z: c.z + Math.sin(a) * s * d, vx: -Math.sin(a) * spin + Math.cos(a) * (fresh ? 0.4 : 0.03), vy: rnd(0, 0.25), vz: Math.cos(a) * spin + Math.sin(a) * (fresh ? 0.4 : 0.03),
          r0: r * 0.2, r1: c.r * rnd(0.24, 0.4), life: rnd(3, 5), fadeIn: 0.9, color, a: 0.5, drag: 0.3, rise: 0.06, wind: 0.08, worn: 0.5, light,
        });
      }
    }
  }

  /** Vehicles that steam, smoke and burn from their engine. */
  private fires(dt: number): void {
    const { e, g, v: { fleet }, share } = this;
    const eye = e.camera.position;
    this.fireAt -= dt;
    let closest: { d: number; at: V3 } | null = null;
    for (const q of g.vehicles) {
      if (q.stage === STAGE.OK) continue;
      const d = fleet.list[q.id]!;
      const pose = poseAt(d, 1);
      const away = Math.hypot(pose.x - eye.x, pose.z - eye.z);
      if (away > 150) continue;
      const [x0, x1, , y1, z0, z1] = SHAPES[d.kind].engine;
      const spot = (h: number, wide = 0.75): V3 => place(pose, rnd(x0, x1) * wide, y1 + h, rnd(z0, z1));
      const [cx, cy, cz] = place(pose, 0, y1 + 0.3, (z0 + z1) / 2);
      const light = this.lightAt(cx, cy + 0.5, cz);
      const key = `v${q.id}`;
      const many = share * (away > 60 ? 0.5 : 1);
      if (q.stage === STAGE.STEAM) {
        for (let i = this.times(key, 14 * many, dt); i > 0; i--) {
          const [x, y, z] = spot(-0.05);
          e.air.add({ x, y, z, vx: rnd(-0.2, 0.2), vy: rnd(0.8, 1.8), vz: rnd(-0.2, 0.2), r0: 0.08, r1: rnd(0.4, 0.8), life: rnd(0.8, 1.6), color: [0.85, 0.86, 0.87], a: 0.34, drag: 1.2, rise: 1.2, worn: 0.9, light });
        }
      } else if (q.stage === STAGE.SMOKE) {
        for (let i = this.times(key, 15 * many, dt); i > 0; i--) {
          const [x, y, z] = spot(0);
          e.air.add({ x, y, z, vy: rnd(1, 2.2), r0: 0.18, r1: rnd(0.9, 1.6), life: rnd(1.8, 3.4), color: [0.11, 0.1, 0.095], a: 0.6, drag: 0.8, rise: 1.7, worn: 0.8, light });
        }
      } else if (q.stage === STAGE.FIRE) {
        // It catches slowly and burns down at the end.
        const big = Math.min(1, 0.45 + q.t / 6) * Math.min(1, 0.3 + (BURN_SEC - q.t) / 8);
        for (let i = this.times(key, 17 * many ** 0.4, dt); i > 0; i--) {
          const [x, y, z] = spot(rnd(-0.32, -0.02), 1.05);
          const r = rnd(0.35, 0.85) * big;
          e.air.add({ x, y, z, vy: rnd(0.2, 0.6), r0: r * 0.7, r1: r, life: rnd(0.5, 1), color: [0.05, 0.04, 0.03], a: 1, heat: rnd(0.5, 0.7), cool: 3, fadeIn: 0.14, drag: 0.5, rise: 0.5, wind: 0.35, flame: true, light });
        }
        for (let i = this.times(`${key}s`, 11 * many ** 0.5, dt); i > 0; i--) {
          const [x, y, z] = spot(rnd(0.7, 1.3) * big, 0.6);
          e.air.add({ x, y, z, vy: rnd(1.8, 2.6), r0: 0.4, r1: rnd(1.8, 3.1), life: rnd(4, 6.5), color: [0.05, 0.046, 0.043], a: 0.74, fadeIn: 0.35, drag: 0.6, rise: 2.1, worn: 0.75, light });
        }
        if (Math.random() < dt * 7 * many) {
          const [x, y, z] = spot(0.2);
          e.air.spark({ x, y, z, vx: rnd(-1, 1), vy: rnd(2, 5), vz: rnd(-1, 1), life: rnd(0.7, 1.5), glow: rnd(0.6, 1.2), wide: 0.006, free: 9, floor: pose.y });
        }
        if (!closest || away < closest.d) closest = { d: away, at: [cx, cy + 0.5, cz] };
      } else
        for (let i = this.times(key, 2.6 * many, dt); i > 0; i--) {
          const [x, y, z] = spot(0);
          e.air.add({ x, y, z, vy: 0.7, r0: 0.15, r1: rnd(0.7, 1.2), life: rnd(2.5, 4), color: [0.3, 0.29, 0.28], a: 0.3, fadeIn: 0.4, rise: 0.8, worn: 0.9, light });
        }
    }
    // The fire lights its surroundings, unsteadily.
    if (closest && this.fireAt <= 0) {
      this.fireAt = rnd(0.07, 0.12);
      e.flash(...closest.at, [1, 0.46, 0.15], rnd(17, 30), 17, 0.24);
    }
  }

  // ---------------------------------------------------------------- grenades, shells and charges
  private thing(kind: FlyKind | 'CHARGE', id: number): Thing | null {
    const part = PART[kind];
    if (!this.set || !part) return null;
    let t = this.things.find((q) => q.id === id);
    if (t) return t;
    t = this.things.find((q) => q.id === 0 && q.part === part);
    if (!t) {
      const probe = Array.from({ length: 6 }, () => new THREE.Vector3());
      const mesh = new THREE.Mesh(this.set.geometry[part], this.e.mats.gear(this.set.tex, { mode: 'PROBE' }, { uProbe: { value: probe } }));
      placePart(mesh, this.set.parts[part]!);
      const group = new THREE.Group();
      group.add(mesh);
      mesh.layers.set(LAYER.NEAR);
      this.e.scene.add(group);
      t = { group, part, probe, id: 0, used: false, last: new THREE.Vector3(), axis: new THREE.Vector3(), turn: 0, lies: 0, gone: 0 };
      this.things.push(t);
    }
    t.id = id;
    t.turn = 0;
    t.lies = 0;
    t.gone = 0;
    t.axis.set(rnd(-1, 1), rnd(-0.3, 0.3), rnd(-1, 1)).normalize();
    t.last.set(NaN, 0, 0);
    return t;
  }
  private lit(t: Thing): void {
    const { x, y, z } = t.group.position;
    this.e.city.probe(x, y + 0.15, z, this.cube);
    probeTo(this.cube, this.e.mats.shared.uKey!.value as THREE.Vector4, t.probe, 1);
  }
  private fly(dt: number, k: number): void {
    const { g } = this;
    for (const t of this.things) t.used = false;
    for (const p of g.flyers) {
      const t = this.thing(p.kind, p.id);
      if (!t) continue;
      t.used = true;
      this.move(t, p, dt, k);
      this.lit(t);
    }
    for (const c of g.placed) {
      const t = this.thing('CHARGE', -1 - c.id);
      if (!t) continue;
      t.used = true;
      const b = this.v.breaches[c.breach]!;
      // It hangs on the side from which it was put there.
      const side = (c.x - (b.box.x0 + b.box.x1) / 2) * b.nx + (c.z - (b.box.z0 + b.box.z1) / 2) * b.nz < 0 ? -1 : 1;
      t.group.position.set(c.x, c.y, c.z);
      t.group.rotation.set(0, Math.atan2(b.nx * side, b.nz * side), 0);
      this.lit(t);
    }
    for (const t of this.things) {
      if (!t.used) t.id = 0;
      t.group.visible = t.used;
    }
  }
  /** Something in flight, between its last two places: a grenade tumbles, a shell flies nose first and leaves a thin trail. */
  private move(t: Thing, p: Flyer, dt: number, k: number): void {
    const b = this.before.get(p.id) ?? [p.x - p.vx * DT, p.y - p.vy * DT, p.z - p.vz * DT];
    const o = t.group;
    o.position.set(lerp(b[0], p.x, k), lerp(b[1], p.y, k), lerp(b[2], p.z, k));
    const speed = Math.hypot(p.vx, p.vy, p.vz);
    if (p.kind === 'FRAG' || p.kind === 'SMOKE' || p.kind === 'STUN') {
      if (!p.rest) t.turn += dt * clamp(speed * 1.5, 0, 17);
      o.quaternion.setFromAxisAngle(t.axis, t.turn);
      // On the ground it lies on its side.
      if (p.rest) t.lies = Math.min(1, t.lies + dt * 7);
      if (t.lies > 0) o.quaternion.slerp(Q.setFromUnitVectors(UP, D.set(t.axis.x, 0, t.axis.z).normalize()), t.lies);
      return;
    }
    if (speed > 0.1) o.quaternion.setFromUnitVectors(UP, D.set(p.vx, p.vy, p.vz).normalize());
    if (Number.isNaN(t.last.x)) t.last.copy(o.position);
    t.gone += t.last.distanceTo(o.position);
    const light: V3 = [0.9, 0.2, 0];
    for (; t.gone > 0.9; t.gone -= 0.9) {
      S.lerpVectors(o.position, t.last, Math.random());
      this.e.air.add({ x: S.x, y: S.y, z: S.z, r0: 0.03, r1: 0.2, life: rnd(0.5, 0.9), color: [0.6, 0.6, 0.59], a: 0.3, fadeIn: 0.02, worn: 0.9, light });
    }
    t.last.copy(o.position);
  }

  /** Draws one of everything without anything being seen, so that all programs exist before the game begins. */
  prime(on: boolean): void {
    this.priming = on;
    this.bits.prime(on);
    for (const m of [this.marks.soot.mesh, this.marks.holes.mesh]) m.visible = on;
    const t = this.thing('FRAG', PRIME);
    if (!t) return;
    t.group.position.set(0, -60, 0);
    t.group.visible = on;
    if (!on) t.id = 0;
  }
  clear(): void {
    this.e.air.clear();
    this.bits.clear();
    this.marks.clear();
    this.due.clear();
  }
}
/** Lamp on the box of a charge, in the axes of the charge. */
const LAMP: V3 = [0.014, -0.018, 0.043];
/** Number of a grenade that is only there to build its program. */
const PRIME = -1e9;
const D = new THREE.Vector3();
const S = new THREE.Vector3();
const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);
