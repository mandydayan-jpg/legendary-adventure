import * as THREE from 'three';
import type { Shared } from './materials.ts';

interface Map3 {
  rt: THREE.WebGLRenderTarget;
  cam: THREE.OrthographicCamera;
  half: number;
  size: number;
  /** Shadow maps are redrawn at most every n-th frame. */
  every: number;
  last: number;
  key: string;
}

const BIAS = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

/**
 * Up to three nested shadow maps around the camera. The widest one holds only things that do not move. It follows the player in
 * long steps and is drawn again only after such a step or when the sun has moved on.
 */
export class ShadowMaps {
  readonly scene = new THREE.Scene();
  private readonly maps: Map3[];
  private readonly off = new THREE.Vector3();
  private readonly bx = new THREE.Vector3();
  private readonly by = new THREE.Vector3();
  private readonly farDir = new THREE.Vector3();
  private readonly farAt = new THREE.Vector3(1e9, 0, 0);
  farDirty = true;
  /** Layers: 1 = near detail and things that move, 2 = far detail. */
  private readonly shared: Shared;
  constructor(shared: Shared, sizes: readonly { half: number; size: number; every: number }[]) {
    this.shared = shared;
    this.maps = sizes.map((s) => {
      const depth = new THREE.DepthTexture(s.size, s.size, THREE.UnsignedIntType);
      depth.format = THREE.DepthFormat;
      depth.compareFunction = THREE.LessEqualCompare;
      depth.minFilter = depth.magFilter = THREE.LinearFilter;
      const rt = new THREE.WebGLRenderTarget(s.size, s.size, { depthTexture: depth, generateMipmaps: false, format: THREE.RedFormat, type: THREE.UnsignedByteType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
      return { rt, cam: new THREE.OrthographicCamera(-s.half, s.half, s.half, -s.half, 0, 1), half: s.half, size: s.size, every: s.every, last: -999, key: '' };
    });
    const n = this.maps.length;
    // The last map is always the wide one and is bound to uSh2.
    this.maps.forEach((m, i) => {
      const slot = i === n - 1 ? 2 : i;
      shared[`uSh${slot}`]!.value = m.rt.depthTexture;
      (shared.uShT!.value as THREE.Vector4).setComponent(slot, (2 * m.half) / m.size);
      (shared.uShN!.value as THREE.Vector4).setComponent(slot, 1 / m.size);
    });
    for (let s = 0; s < 3; s++) if (!shared[`uSh${s}`]!.value) shared[`uSh${s}`]!.value = this.maps[n - 1]!.rt.depthTexture;
  }

  /** Follows the camera in whole texels so that shadow edges do not crawl. */
  update(r: THREE.WebGLRenderer, eye: THREE.Vector3, look: THREE.Vector3, sun: THREE.Vector3, frame: number): void {
    const up = Math.abs(sun.y) > 0.98 ? this.by.set(1, 0, 0) : this.by.set(0, 1, 0);
    this.bx.crossVectors(up, sun).normalize();
    this.by.crossVectors(sun, this.bx).normalize();
    const n = this.maps.length;
    const target = r.getRenderTarget();
    this.maps.forEach((m, i) => {
      const wide = i === n - 1;
      if (wide) {
        if (!this.farDirty && this.farDir.dot(sun) > 0.99997 && Math.hypot(eye.x - this.farAt.x, eye.z - this.farAt.z) < m.half * 0.16) return;
        this.farDirty = false;
        this.farAt.set(eye.x, 0, eye.z);
        this.farDir.copy(sun);
      } else if (frame - m.last < m.every) return;
      m.last = frame;
      const c = this.off.copy(wide ? this.farAt : eye);
      if (!wide) c.addScaledVector(look, m.half * 0.62);
      const step = (2 * m.half) / m.size;
      const u = Math.round(c.dot(this.bx) / step) * step;
      const v = Math.round(c.dot(this.by) / step) * step;
      const w = c.dot(sun);
      const back = wide ? m.half + 90 : 90;
      m.cam.near = 0;
      m.cam.far = back + (wide ? m.half + 90 : 60);
      m.cam.updateProjectionMatrix();
      m.cam.position.set(0, 0, 0).addScaledVector(this.bx, u).addScaledVector(this.by, v).addScaledVector(sun, w + back);
      m.cam.matrixAutoUpdate = false;
      m.cam.matrix.makeBasis(this.bx, this.by, sun).setPosition(m.cam.position);
      m.cam.matrixWorld.copy(m.cam.matrix);
      m.cam.matrixWorldInverse.copy(m.cam.matrix).invert();
      m.cam.matrixWorldAutoUpdate = false;
      m.cam.layers.set(wide || i > 0 ? 2 : 1);
      if (!wide && i > 0) m.cam.layers.enable(3);
      const slot = wide ? 2 : i;
      (this.shared[`uShM${slot}`]!.value as THREE.Matrix4).copy(BIAS).multiply(m.cam.projectionMatrix).multiply(m.cam.matrixWorldInverse);
      r.setRenderTarget(m.rt);
      r.clear();
      r.render(this.scene, m.cam);
    });
    r.setRenderTarget(target);
  }

  dispose(): void {
    for (const m of this.maps) {
      m.rt.depthTexture?.dispose();
      m.rt.dispose();
    }
  }
}

/** Small map for what is held in front of the eye or for the cabin around it: hands and weapon, wheel and seats throw shadows on each other. */
export class OwnShadow {
  /** Layer of the shapes that are drawn into this map. */
  static readonly LAYER = 5;
  readonly matrix = new THREE.Matrix4();
  readonly texture: THREE.DepthTexture;
  readonly size: number;
  readonly texel: number;
  private readonly rt: THREE.WebGLRenderTarget;
  private readonly cam: THREE.OrthographicCamera;
  private readonly mid: readonly [number, number, number];
  private readonly reach: number;
  private readonly at = new THREE.Vector3();
  private readonly x = new THREE.Vector3();
  private readonly y = new THREE.Vector3();
  /** From the axes of the object to the map, as it was drawn. */
  private readonly drawn = new THREE.Matrix4();
  /** half: from the middle to the edge, mid: middle in the space of the object, reach: from there towards the sun and away from it, all in metres. */
  constructor(size: number, half: number, mid: readonly [number, number, number] = [0, -0.05, 0], reach = 1.5) {
    this.mid = mid;
    this.reach = reach;
    this.size = size;
    this.texel = (2 * half) / size;
    const d = new THREE.DepthTexture(size, size, THREE.UnsignedIntType);
    d.format = THREE.DepthFormat;
    d.compareFunction = THREE.LessEqualCompare;
    d.minFilter = d.magFilter = THREE.LinearFilter;
    this.texture = d;
    this.rt = new THREE.WebGLRenderTarget(size, size, { depthTexture: d, generateMipmaps: false, format: THREE.RedFormat, type: THREE.UnsignedByteType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.cam = new THREE.OrthographicCamera(-half, half, half, -half, 0, reach * 2);
    this.cam.updateProjectionMatrix();
    this.cam.layers.set(OwnShadow.LAYER);
    this.cam.matrixAutoUpdate = false;
    this.cam.matrixWorldAutoUpdate = false;
  }

  draw(r: THREE.WebGLRenderer, gun: THREE.Object3D, sun: THREE.Vector3): void {
    this.at.set(...this.mid).applyMatrix4(gun.matrixWorld);
    const c = this.cam;
    this.x.set(0, 1, 0);
    if (Math.abs(sun.y) > 0.98) this.x.set(1, 0, 0);
    this.x.cross(sun).normalize();
    this.y.crossVectors(sun, this.x);
    c.matrix.makeBasis(this.x, this.y, sun).setPosition(this.at.addScaledVector(sun, this.reach));
    c.matrixWorld.copy(c.matrix);
    c.matrixWorldInverse.copy(c.matrix).invert();
    this.matrix.copy(BIAS).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    this.drawn.copy(this.matrix).multiply(gun.matrixWorld);
    const old = r.getRenderTarget();
    r.setRenderTarget(this.rt);
    r.clear();
    r.render(gun, c);
    r.setRenderTarget(old);
  }

  /** The object has moved without turning in the light: the same map goes along with it. */
  carry(to: THREE.Matrix4): void {
    this.matrix.copy(to).invert().premultiply(this.drawn);
  }

  dispose(): void {
    this.texture.dispose();
    this.rt.dispose();
  }
}
