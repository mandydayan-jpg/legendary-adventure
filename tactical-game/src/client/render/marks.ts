import * as THREE from 'three';
import type { CollisionWorld } from '../../shared/collision.ts';
import type { Village } from '../../shared/village.ts';
import type { Engine } from './engine.ts';
import { LAYER } from './engine.ts';

type V3 = readonly [number, number, number];
/** What a round leaves behind. */
export type Hole = 'STONE' | 'METAL' | 'WOOD' | 'EARTH';
const KIND: Readonly<Record<Hole, number>> = { STONE: 1, METAL: 2, WOOD: 3, EARTH: 4 };
/** Fields along one side of a patch of soot, how many of them and how many holes are kept. */
const CELLS = 16;
const SOOT = [8, 14, 24] as const;
const HOLES = [60, 140, 300] as const;
/** The place where the picture of a wall or of the ground may lie beside its solid, metres. */
const SLACK = 0.035;

const VERTEX = /* glsl */ `
in vec3 aNor;
in vec2 aAt;      // place in the mark, -1 to 1
in vec3 aMark;    // kind, seed, strength
in vec3 aMid;     // middle of the mark
in vec3 aLit;     // light around it: sky, bounced sun, lamps
out vec3 vP;
out vec3 vN;
out vec2 vQ;
flat out vec3 vM;
flat out vec3 vL;
out vec3 vOut;
void main() {
  vP = position;
  vN = aNor;
  vQ = aAt;
  vM = aMark;
  vL = aLit;
  vOut = position - aMid;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.);
}`;
/** A mark is multiplied over what is there: below one it darkens, above one it shows fresh, brighter material. */
const FRAGMENT = /* glsl */ `
uniform sampler2D uNoise;
in vec3 vP;
in vec3 vN;
in vec2 vQ;
flat in vec3 vM;
flat in vec3 vL;
in vec3 vOut;
out vec4 o;
void main() {
  float r = length(vQ), kind = vM.x, seed = vM.y;
  float px = fwidth(r);
  if (r > 1.) discard;
  vec3 f;
  if (kind < .5) {
    // Soot: thick in the middle, thrown outwards in streaks.
    float a = atan(vQ.y, vQ.x) / 6.2831853;
    float rays = texture(uNoise, vec2(a * 3., r * .06 + seed)).r * .6 + texture(uNoise, vec2(a * 8., r * .11 + seed * 1.7)).g * .4;
    float spots = texture(uNoise, vQ * .55 + seed).r, fine = texture(uNoise, vQ * 2.1 + seed * 3.).g;
    float k = 1. - r + (rays - .5) * 1.25 * smoothstep(.08, .5, r) + (spots - .5) * .35;
    k = smoothstep(.06, .92, k) * smoothstep(1., .8, r);
    k *= .72 + .5 * fine;
    // Right in the middle the blast has swept the ground clean again and left pale ash.
    float ash = smoothstep(.2, .02, r + (fine - .5) * .16) * .35;
    f = mix(vec3(1.), vec3(.10, .092, .085), clamp(k, 0., 1.) * (1. - ash) * vM.z);
  } else {
    float n = texture(uNoise, vQ * .23 + seed).r - .5, m = texture(uNoise, vQ * .8 + seed * 2.3).g - .5;
    float e = max(px, .05);
    float hole, chip = 0., soft = 0.;
    float steep = 0.;
    vec3 fresh = vec3(1.);
    if (kind < 1.5) {
      // Plaster and stone break away around the hole and show their pale inside.
      hole = smoothstep(.24 + e, .24 - e, r + m * .1);
      chip = smoothstep(.66 + e, .66 - e, r + n * .75 + m * .25);
      steep = chip * smoothstep(.3, .62, r + n * .75) * 1.2;
      soft = smoothstep(1., .5, r) * .16;
      fresh = vec3(1.42, 1.38, 1.3);
    } else if (kind < 2.5) {
      // Paint splits off around a smooth hole with a bright rim.
      hole = smoothstep(.34 + e, .34 - e, r);
      chip = smoothstep(.56 + e, .56 - e, r + n * .25);
      steep = chip * .9;
      fresh = vec3(1.7);
    } else if (kind < 3.5) {
      hole = smoothstep(.3 + e, .3 - e, length(vQ * vec2(1.5, 1.)) + m * .12);
      chip = smoothstep(.75 + e, .75 - e, length(vQ * vec2(2.2, .9)) + n * .5);
      fresh = vec3(1.35, 1.25, 1.1);
    } else {
      hole = smoothstep(.62, .05, r + n * .7 + m * .3) * .42;
      steep = smoothstep(.95, .5, r + n * .4) * smoothstep(.1, .5, r);
    }
    // The edges of the crater face the light or turn away from it.
    vec3 N = normalize(vN);
    vec3 B = normalize(N - vOut / max(length(vOut), 1e-4) * steep * .9);
    vec3 A = (mix(uSkyHor, uSkyZen, .5 + .5 * N.y) * vL.x + uBounceCol * vL.y + uLampCol * vL.z) + 1e-3;
    vec3 S = uSunCol * sunAt(vP, N);
    vec3 was = A + S * max(dot(N, uSunDir), 0.), is = A * (1. - .35 * steep) + S * max(dot(B, uSunDir), 0.);
    f = is / was * mix(vec3(1.), fresh, chip) * (1. - soft);
    f = mix(f, vec3(.07), hole);
    // Far away only the mean of it is left.
    f = mix(f, vec3(.78), smoothstep(.35, 1.1, px));
    f = mix(vec3(1.), f, vM.z);
  }
  o = vec4(mix(f, vec3(1.), airAt(vP).a), 1.);
}`;

/** One set of patches of the same shape. The oldest one makes room for a new one. */
class Patches {
  readonly mesh: THREE.Mesh;
  private readonly at: Record<'position' | 'aNor' | 'aAt' | 'aMark' | 'aMid' | 'aLit', THREE.BufferAttribute>;
  private readonly index: THREE.BufferAttribute;
  private readonly most: number;
  private readonly n: number;
  private next = 0;
  constructor(most: number, cells: number, mat: THREE.Material) {
    this.most = most;
    this.n = cells + 1;
    const v = this.n * this.n * most;
    const g = new THREE.BufferGeometry();
    const row = (name: string, size: number): THREE.BufferAttribute => {
      const a = new THREE.BufferAttribute(new Float32Array(v * size), size);
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, a);
      return a;
    };
    this.at = { position: row('position', 3), aNor: row('aNor', 3), aAt: row('aAt', 2), aMark: row('aMark', 3), aMid: row('aMid', 3), aLit: row('aLit', 3) };
    this.index = new THREE.BufferAttribute(v > 65535 ? new Uint32Array(cells * cells * 6 * most) : new Uint16Array(cells * cells * 6 * most), 1);
    this.index.setUsage(THREE.DynamicDrawUsage);
    g.setIndex(this.index);
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 11;
    this.mesh.visible = false;
    this.mesh.layers.set(LAYER.NEAR);
  }
  /** place: writes the spot that belongs to -1..1, -1..1 and says whether the surface is there. Returns false when nothing of it is. */
  add(mid: V3, nor: V3, light: V3, kind: number, strength: number, place: (u: number, v: number, out: THREE.Vector3) => boolean): boolean {
    const { n, at, index } = this;
    const slot = this.next;
    const first = slot * n * n;
    const ok: boolean[] = [];
    const seed = Math.random();
    for (let j = 0, k = first; j < n; j++)
      for (let i = 0; i < n; i++, k++) {
        const u = (i / (n - 1)) * 2 - 1;
        const v = (j / (n - 1)) * 2 - 1;
        ok.push(place(u, v, P));
        at.position.setXYZ(k, P.x, P.y, P.z);
        at.aNor.setXYZ(k, ...nor);
        at.aAt.setXY(k, u, v);
        at.aMark.setXYZ(k, kind, seed, strength);
        at.aMid.setXYZ(k, ...mid);
        at.aLit.setXYZ(k, ...light);
      }
    const to = slot * (n - 1) * (n - 1) * 6;
    let any = false;
    for (let j = 0, k = to; j < n - 1; j++)
      for (let i = 0; i < n - 1; i++, k += 6) {
        const a = j * n + i;
        const good = ok[a]! && ok[a + 1]! && ok[a + n]! && ok[a + n + 1]!;
        any ||= good;
        const f = first;
        index.array.set(good ? [f + a, f + a + 1, f + a + n, f + a + n, f + a + 1, f + a + n + 1] : [f, f, f, f, f, f], k);
      }
    if (!any) return false;
    this.next = (slot + 1) % this.most;
    for (const a of Object.values(at)) {
      a.addUpdateRange(first * a.itemSize, n * n * a.itemSize);
      a.needsUpdate = true;
    }
    index.addUpdateRange(to, (n - 1) * (n - 1) * 6);
    index.needsUpdate = true;
    this.mesh.visible = true;
    return true;
  }
  clear(): void {
    this.index.array.fill(0);
    this.index.clearUpdateRanges();
    this.index.needsUpdate = true;
    this.next = 0;
    this.mesh.visible = false;
  }
}

/** Traces on the ground and on walls: soot of blasts and holes of rounds. They follow the surface that is really there and end where it ends. */
export class Marks {
  readonly soot: Patches;
  readonly holes: Patches;
  private readonly coll: CollisionWorld;
  private readonly v: Village;
  constructor(e: Engine, v: Village) {
    this.v = v;
    this.coll = v.coll;
    const mat = e.mats.lit(VERTEX, FRAGMENT, {}, {
      transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6, blending: THREE.CustomBlending,
      blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    });
    this.soot = new Patches(SOOT[e.q.tier], CELLS, mat);
    this.holes = new Patches(HOLES[e.q.tier], 1, mat);
    e.scene.add(this.soot.mesh, this.holes.mesh);
  }

  /** Only surfaces that are drawn as they are for a round: the ground, walls, floors and stairs. Panels that can be blown out of a wall are not among them. */
  takes(solid: number): boolean {
    return solid < 0 || (solid < this.v.walls && !this.v.breaches.some((b) => b.solid === solid));
  }

  /** Looks for the surface under a mark: from its middle by u and v metres along the axes, straight against the direction it faces. */
  private patch(set: Patches, at: V3, nor: V3, half: number, kind: number, strength: number, light: V3): boolean {
    const [nx, ny, nz] = nor;
    N.set(nx, ny, nz);
    X.set(Math.abs(ny) > 0.9 ? 1 : 0, 0, 0).cross(N);
    if (X.lengthSq() < 0.1) X.set(0, 1, 0).cross(N);
    X.normalize();
    Y.crossVectors(N, X);
    if (set === this.soot || kind !== KIND.WOOD) {
      const a = Math.random() * Math.PI * 2;
      Q.setFromAxisAngle(N, a);
      X.applyQuaternion(Q);
      Y.applyQuaternion(Q);
    }
    const flat = ny > 0.75;
    // On the ground the mark follows bumps and kerbs, on a wall it stays in its plane.
    const reach = flat ? 0.45 : SLACK;
    const from = reach + 0.02;
    return set.add(at, nor, light, kind, strength, (u, v, out) => {
      out.set(at[0] + (X.x * u + Y.x * v) * half, at[1] + (X.y * u + Y.y * v) * half, at[2] + (X.z * u + Y.z * v) * half);
      const c = this.coll;
      const t = c.raycast(out.x + nx * from, out.y + ny * from, out.z + nz * from, -nx, -ny, -nz, from + reach);
      if (t >= from + reach || t <= 1e-4 || c.nx * nx + c.ny * ny + c.nz * nz < 0.72 || !this.takes(c.hitBox)) return false;
      const up = (c.hitBox < 0 ? 0.009 : 0.003) - (t - from);
      out.set(out.x + nx * up, out.y + ny * up, out.z + nz * up);
      return true;
    });
  }
  /** Soot of a blast on a surface. */
  scorch(at: V3, nor: V3, radius: number, strength: number, light: V3): void {
    this.patch(this.soot, at, nor, radius, 0, strength, light);
  }
  /** Where a round has gone in. */
  hole(at: V3, nor: V3, radius: number, kind: Hole, light: V3): boolean {
    return this.patch(this.holes, at, nor, radius, KIND[kind], 1, light);
  }
  clear(): void {
    this.soot.clear();
    this.holes.clear();
  }
}
const P = new THREE.Vector3();
const N = new THREE.Vector3();
const X = new THREE.Vector3();
const Y = new THREE.Vector3();
const Q = new THREE.Quaternion();
