import * as THREE from 'three';
import type { ArmsMeta, Side } from './arms.ts';
import { armGeometry, ArmRig } from './arms.ts';
import type { Loader, Num, Pack } from './assets.ts';
import { texture } from './assets.ts';
import type { GearTextures } from './materials.ts';
import { weaveTexture } from './materials.ts';

type V3 = [number, number, number];
export type SetName = 'm4' | 'optics' | 'launcher' | 'negev' | 'mag' | 'red' | 'gear';
/** Window of a sight. w, h: size, r: radius of its corners, y: place along the rail, back: from there to the edge the eye looks into. */
export interface OpticMeta {
  shape: 'rect' | 'round';
  w: number;
  h: number;
  r: number;
  y: number;
  back: number;
}
/** Points of a weapon in its own space. Metres, origin on the bore above the trigger, x right, y up, z back. */
export type GunPoints = Record<string, number | V3 | [number, number]>;
interface PartMeta {
  c: V3;
  s: number;
  lo: V3;
  hi: V3;
  tris: number;
}
interface SetMeta {
  parts: Record<string, PartMeta>;
  meta: Record<string, unknown>;
}
export interface GunSet {
  parts: Record<string, PartMeta>;
  geometry: Record<string, THREE.BufferGeometry>;
  meta: Record<string, unknown>;
  tex: GearTextures;
}
export interface ArmSet {
  rigs: Record<Side, ArmRig>;
  geometry: Record<Side, THREE.BufferGeometry>;
  tex: GearTextures;
  weave: THREE.IUniform;
  meta: ArmsMeta;
}

/** Loads weapons, equipment and arms when they are needed and keeps them. */
export class Armoury {
  private readonly sets = new Map<SetName, Promise<GunSet>>();
  private armSet: Promise<ArmSet> | null = null;
  private readonly r: THREE.WebGLRenderer;
  private readonly load: Loader;
  private readonly small: boolean;
  private readonly aniso: number;
  constructor(r: THREE.WebGLRenderer, load: Loader, small: boolean, aniso: number) {
    this.r = r;
    this.load = load;
    this.small = small;
    this.aniso = Math.min(aniso, r.capabilities.getMaxAnisotropy());
  }

  private async textures(name: string): Promise<GearTextures> {
    const s = this.small ? '_s' : '';
    const [c, n, m] = await Promise.all(['c', 'n', 'm'].map((k) => this.load.image(`${name}_${k}${s}.avif`)));
    const t = { color: { value: texture(this.r, c!, { srgb: true, aniso: this.aniso }) }, relief: { value: texture(this.r, n!, { aniso: this.aniso }) }, mask: { value: texture(this.r, m!, { aniso: 2 }) } };
    c!.close();
    n!.close();
    m!.close();
    return t;
  }

  set(name: SetName): Promise<GunSet> {
    let p = this.sets.get(name);
    if (!p) {
      p = Promise.all([this.load.pack<SetMeta>(`${name}.bin`), this.textures(name)]).then(([k, tex]) => {
        const geometry: Record<string, THREE.BufferGeometry> = {};
        for (const part of Object.keys(k.meta.parts)) geometry[part] = partGeometry(k, part);
        return { parts: k.meta.parts, geometry, meta: k.meta.meta, tex };
      });
      this.sets.set(name, p);
    }
    return p;
  }

  arms(): Promise<ArmSet> {
    this.armSet ??= Promise.all([this.load.pack<ArmsMeta>('arms.bin'), this.textures('arms')]).then(([p, tex]) => {
      const lod = this.small ? 1 : 0;
      const weave = weaveTexture();
      this.r.initTexture(weave);
      return { rigs: { L: new ArmRig(p.meta.rig, 'L'), R: new ArmRig(p.meta.rig, 'R') }, geometry: { L: armGeometry(p, lod, 'L'), R: armGeometry(p, lod, 'R') }, tex, weave: { value: weave }, meta: p.meta };
    });
    return this.armSet;
  }
}

function partGeometry(k: Pack<SetMeta>, part: string): THREE.BufferGeometry {
  const a = (s: string): Num => k.a[`${part}_${s}`]!;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(a('p'), 4, true));
  g.setAttribute('normal', new THREE.BufferAttribute(a('n'), 4, true));
  g.setAttribute('uv', new THREE.BufferAttribute(a('u'), 2, true));
  g.setIndex(new THREE.BufferAttribute(a('i'), 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Math.sqrt(3));
  return g;
}

/** Stored positions are fractions of the size of the part. This brings them to metres in the space of the weapon. */
export function placePart(m: THREE.Object3D, p: PartMeta): void {
  m.matrixAutoUpdate = false;
  m.matrix.makeScale(p.s, p.s, p.s).setPosition(p.c[0], p.c[1], p.c[2]);
}
