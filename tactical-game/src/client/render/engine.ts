import * as THREE from 'three';
import { CORE_HALF } from '../../shared/config.ts';
import type { Outskirts } from '../../shared/outskirts.ts';
import type { Weather } from '../../shared/sky.ts';
import { WIND_DIR } from '../../shared/terrain.ts';
import { Air } from './air.ts';
import { decode, layeredTexture, Loader, texture } from './assets.ts';
import type { CityMeta, MeshData } from './city.ts';
import { CHUNK, CHUNKS, City, toGeometry } from './city.ts';
import type { Car } from './cars.ts';
import { Dunes, wideMap } from './dunes.ts';
import { HeadLamps } from './lamps.ts';
import type { LevelTextures } from './materials.ts';
import { Materials, MAX_LAYERS, noiseTexture, POINT_LIGHTS } from './materials.ts';
import { Post } from './post.ts';
import type { Quality } from './quality.ts';
import { Scatter } from './scatter.ts';
import { ShadowMaps } from './shadows.ts';
import { Sky } from './sky.ts';

/** Layers: 0 = always, 1 = near detail and moving things, 2 = far detail. Mirror and environment views draw 0 and 2, the mirror also 4. */
export const LAYER = { ALL: 0, NEAR: 1, FAR: 2, MIRROR: 4 } as const;

interface Chunk {
  x: number;
  z: number;
  far: THREE.Group;
  near: THREE.Group | null;
  farShadow: THREE.Group;
  nearShadow: THREE.Group | null;
  show: boolean;
}
/** A panel of the village that a charge can remove. */
export interface Panel {
  breach: number;
  mesh: THREE.Group;
  shadow: THREE.Group;
}

export interface EngineStats {
  calls: number;
  triangles: number;
  chunks: number;
  tiles: number;
  objects: number;
  scale: number;
}

/** Owns the renderer and the static world. Everything that moves is added to `scene` and `shadows.scene` by its owner. */
export class Engine {
  readonly r: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  /** The nearest thing is 12 cm away: every centimetre more here makes far surfaces easier to tell apart in the depth buffer. */
  readonly camera = new THREE.PerspectiveCamera(65, 1, 0.12, 1500);
  readonly mats: Materials;
  readonly post: Post;
  readonly noise: THREE.Texture;
  /** Smoke, dust and fire. */
  readonly air: Air;
  /** Head lamps of the vehicles. */
  readonly lamps: HeadLamps;
  /** Vehicles whose lamps glow. */
  cars: readonly Car[] = [];
  sky!: Sky;
  shadows!: ShadowMaps;
  city!: City;
  dunes!: Dunes;
  scatter!: Scatter;
  panels: Panel[] = [];
  /** Work that needs the sun of this frame, done before the main view is drawn. */
  readonly before: ((r: THREE.WebGLRenderer) => void)[] = [];
  textures!: LevelTextures;
  tiles!: { color: THREE.IUniform; relief: THREE.IUniform; card: THREE.IUniform };
  readonly stats: EngineStats = { calls: 0, triangles: 0, chunks: 0, tiles: 0, objects: 0, scale: 1 };
  hour = 15.5;
  weather: Weather = 'CLEAR';
  wet = 0;
  rain = 0;
  /** Resolution scale, lowered when frames take too long. */
  scale = 1;
  time = 0;
  /** Behind the menu the smoke hangs still, like everything else. */
  still = false;
  private frame = 0;
  private chunks: Chunk[] = [];
  private level!: { surface: THREE.Material; loose: THREE.Material; prop: THREE.Material; leaves: THREE.Material; depth: THREE.Material; leafDepth: THREE.Material };
  private readonly look = new THREE.Vector3();
  private readonly env: THREE.WebGLCubeRenderTarget[];
  private readonly envCam: THREE.CubeCamera;
  private envFace = 0;
  private envAt = 0;
  private envReady = false;
  private readonly mirror: THREE.WebGLRenderTarget | null;
  private readonly mirrorCam = new THREE.PerspectiveCamera();
  private readonly mirrorU: THREE.IUniform = { value: null };
  private ground!: THREE.Mesh;
  private readonly lights: { life: number; max: number; power: THREE.Vector3; reach: number }[] = Array.from({ length: POINT_LIGHTS }, () => ({ life: 0, max: 1, power: new THREE.Vector3(), reach: 0 }));

  readonly q: Quality;
  constructor(canvas: HTMLCanvasElement, q: Quality) {
    this.q = q;
    this.r = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    this.r.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.r.toneMapping = THREE.NoToneMapping;
    this.r.info.autoReset = false;
    this.r.sortObjects = true;
    this.noise = noiseTexture();
    this.r.initTexture(this.noise);
    this.mats = new Materials({ shadowMaps: q.shadows.length - 1, taps: q.shadowTaps, rich: q.rich, mirror: q.mirror > 0 });
    this.mats.shared.uNoise!.value = this.noise;
    this.post = new Post(this.r, { samples: q.samples, ao: q.ao, bloom: 6, dof: q.tier === 2 ? 24 : q.tier === 1 ? 12 : 0 }, this.noise);
    this.air = new Air(this.mats, q.particles);
    this.lamps = new HeadLamps(this.mats, q);
    const envOpt = { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter } as const;
    this.env = [new THREE.WebGLCubeRenderTarget(q.envSize, envOpt), new THREE.WebGLCubeRenderTarget(q.envSize, envOpt)];
    this.envCam = new THREE.CubeCamera(0.3, Math.min(700, q.viewM), this.env[0]!);
    this.envCam.coordinateSystem = THREE.WebGLCoordinateSystem;
    this.envCam.updateCoordinateSystem();
    for (const c of this.envCam.children) {
      c.layers.set(LAYER.ALL);
      c.layers.enable(LAYER.FAR);
    }
    (this.mats.shared.uEnvP!.value as THREE.Vector2).set(1, Math.log2(q.envSize));
    this.mirror = q.mirror > 0 ? new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, generateMipmaps: false, samples: 0 }) : null;
    this.mirrorU.value = this.mirror?.texture ?? null;
    this.mirrorCam.layers.set(LAYER.ALL);
    this.mirrorCam.layers.enable(LAYER.FAR);
    this.mirrorCam.layers.enable(LAYER.MIRROR);
    this.camera.layers.enable(LAYER.NEAR);
    this.camera.layers.enable(LAYER.FAR);
    this.camera.far = q.viewM * 1.25;
  }

  async load(base: string, onProgress: (share: number, bytes: number) => void, outside: Outskirts, hidden: readonly string[] = []): Promise<void> {
    const { r, q } = this;
    const L = new Loader(base, onProgress);
    L.expect(q.textureSize > 512 ? 26e6 : 11.5e6);
    this.sky = new Sky(this.mats.shared, L, r);
    this.scene.add(this.sky.mesh);
    this.shadows = new ShadowMaps(this.mats.shared, q.shadows);
    const s = q.lightmap ? '' : '_s';
    const p = q.propTexture ? '' : '_s';
    const aniso = Math.min(q.aniso, r.capabilities.getMaxAnisotropy());
    const layers = q.textureSize > 512 ? 'layers1024.bin' : 'layers512.bin';
    const pause = (): Promise<void> => new Promise((res) => setTimeout(res));
    const wide = wideMap(q.tier === 2 ? 1024 : 512, pause);
    const [geo, light, tex, l0, l1, mask, splat, drift, pc, pn, leaf] = await Promise.all([
      L.pack<CityMeta>('city.bin'), L.pack<{ max: number[]; n: number; ys: number[]; points: number }>('light.bin'), L.blobs(layers), L.image(`light0${s}.avif`), L.image(`light1${s}.avif`),
      L.image('mask.avif'), L.image('splat.avif'), L.image('drift.avif'), L.image(`props_c${p}.avif`), L.image(`props_n${p}.avif`), L.image('foliage.avif'),
    ]);
    this.city = new City(geo, light);
    for (const n of hidden) this.city.skip.add(n);
    const n = tex.meta.count!;
    const size = q.textureSize;
    const color = layeredTexture(r, size, n, true, aniso);
    const relief = layeredTexture(r, size, n, false, aniso);
    const queue = tex.files.slice();
    const work = async (): Promise<void> => {
      for (let f = queue.shift(); f; f = queue.shift()) {
        const img = await decode(f.data);
        let put: ImageBitmap = img;
        if (img.width !== size) {
          put = await createImageBitmap(img, { resizeWidth: size, resizeHeight: size, resizeQuality: 'high' });
          img.close();
        }
        (f.name.endsWith('c') ? color : relief).put(put, Number.parseInt(f.name, 10));
        put.close();
      }
    };
    await Promise.all([work(), work(), work(), work()]);
    color.finish();
    relief.finish();
    const pad = (key: 'size' | 'lum'): number[] => Array.from({ length: MAX_LAYERS }, (_, i) => {
      const l = this.city.meta.layers[i];
      return !l ? 1 : key === 'size' ? l.size : l.avg[0] * 0.3 + l.avg[1] * 0.6 + l.avg[2] * 0.1;
    });
    const u: LevelTextures = {
      color: { value: color.tex }, relief: { value: relief.tex }, size: { value: pad('size') }, mean: { value: pad('lum') },
      light0: { value: texture(r, l0, { mips: false }) }, light1: { value: texture(r, l1, { mips: false }) }, mask: { value: texture(r, mask, { mips: false }) }, splat: { value: texture(r, splat, { mips: true, aniso: 4 }) }, drift: { value: texture(r, drift, { mips: true, aniso: 4 }) },
    };
    const tile = { value: texture(r, pc, { srgb: true, aniso }) };
    const tileN = { value: texture(r, pn, { aniso }) };
    const card = { value: texture(r, leaf, { srgb: true, aniso: 4 }) };
    for (const b of [l0, l1, mask, splat, drift, pc, pn, leaf]) b.close();
    this.textures = u;
    this.tiles = { color: tile, relief: tileN, card };
    const w = await wide;
    w.anisotropy = 4;
    this.mats.shared.uWide!.value = w;
    r.initTexture(w);
    this.level = {
      surface: this.mats.level(u, true), loose: this.mats.level(u, false), prop: this.mats.prop(tile, tileN), leaves: this.mats.leaves(card),
      depth: this.mats.depth(), leafDepth: this.mats.depth(card),
    };
    const id = (k: string): number => this.city.meta.layers.findIndex((l) => l.id === k);
    const gm = this.mats.ground(u, this.mirrorU, id);
    this.ground = new THREE.Mesh(this.city.ground(), gm);
    this.ground.matrixAutoUpdate = false;
    this.ground.renderOrder = 5;
    this.scene.add(this.ground);
    this.dunes = new Dunes(this.mats, u, id, q.tiles, q.viewM);
    this.dunes.wide.layers.set(LAYER.FAR);
    this.dunes.cast.layers.enableAll();
    this.scene.add(this.dunes.main, this.dunes.wide);
    this.shadows.scene.add(this.dunes.cast);
    this.scatter = new Scatter(this.city, {
      loose: this.mats.level(u, false, 'OPEN_AIR'), prop: this.mats.prop(tile, tileN, 'OPEN_AIR'), leaves: this.mats.leaves(card, 'OPEN_AIR'), depth: this.level.depth, leafDepth: this.level.leafDepth,
    }, outside, q.tier, q.nearDist, q.propsM, q.plantsM);
    this.scene.add(this.scatter.group);
    this.shadows.scene.add(this.scatter.shadows);
    for (let c = 0; c < CHUNKS * CHUNKS; c++) {
      const [x, , z] = City.origin(c);
      const g = this.city.surfaces(c);
      if (g) {
        this.scene.add(this.place(new THREE.Mesh(g, this.level.surface), c, LAYER.ALL));
        const sh = this.place(new THREE.Mesh(g, this.level.depth), c, LAYER.ALL);
        sh.layers.enable(LAYER.NEAR);
        sh.layers.enable(LAYER.FAR);
        this.shadows.scene.add(sh);
      }
      const [far, farShadow] = this.group(c, this.city.parts(c, true), LAYER.FAR);
      this.scene.add(far);
      this.shadows.scene.add(farShadow);
      this.chunks.push({ x, z, far, near: null, farShadow, nearShadow: null, show: true });
      if (c % 8 === 7) await new Promise((res) => setTimeout(res));
    }
    for (const [i, breach] of this.city.meta.dyn) {
      const { chunk, data } = this.city.single(i);
      const [mesh, shadow] = this.group(chunk, data, LAYER.ALL);
      shadow.children.forEach((m) => m.layers.enableAll());
      this.scene.add(mesh);
      this.shadows.scene.add(shadow);
      this.panels.push({ breach, mesh, shadow });
    }
    await this.sky.preload(this.hour, this.weather);
  }

  private place(m: THREE.Mesh, chunk: number, layer: number): THREE.Mesh {
    const [x, y, z] = City.origin(chunk);
    m.matrixAutoUpdate = false;
    m.matrix.makeScale(0.001, 0.001, 0.001).setPosition(x, y, z);
    m.matrixWorld.copy(m.matrix);
    m.matrixWorldAutoUpdate = false;
    m.layers.set(layer);
    return m;
  }

  private group(chunk: number, data: MeshData[], layer: number): [THREE.Group, THREE.Group] {
    const a = new THREE.Group();
    const b = new THREE.Group();
    for (const d of data) {
      const g = toGeometry(d);
      a.add(this.place(new THREE.Mesh(g, d.kind === 0 ? this.level.loose : d.kind === 1 ? this.level.prop : this.level.leaves), chunk, layer));
      b.add(this.place(new THREE.Mesh(g, d.kind === 2 ? this.level.leafDepth : this.level.depth), chunk, layer));
    }
    return [a, b];
  }

  /** Swaps in the detailed version of nearby chunks, at most one build per frame. */
  private stream(x: number, z: number, all = false): void {
    let best = -1;
    let bestD = Infinity;
    this.chunks.forEach((c, i) => {
      const dx = Math.max(0, Math.abs(x - c.x) - CHUNK / 2);
      const dz = Math.max(0, Math.abs(z - c.z) - CHUNK / 2);
      const d = Math.hypot(dx, dz);
      if (c.near) {
        if (d > this.q.nearDist + 7) this.drop(c);
      } else if (d < this.q.nearDist && d < bestD) {
        best = i;
        bestD = d;
      }
    });
    if (best < 0) return;
    const c = this.chunks[best]!;
    [c.near, c.nearShadow] = this.group(best, this.city.parts(best, false), LAYER.NEAR);
    this.scene.add(c.near);
    this.shadows.scene.add(c.nearShadow);
    // The camera and the first shadow map skip the far version while the near one is there.
    c.far.children.forEach((m) => m.layers.set(LAYER.FAR));
    if (all) this.stream(x, z, true);
  }

  private drop(c: Chunk): void {
    if (!c.near) return;
    c.near.children.forEach((m) => (m as THREE.Mesh).geometry.dispose());
    this.scene.remove(c.near);
    this.shadows.scene.remove(c.nearShadow!);
    c.near = c.nearShadow = null;
  }

  /** Shows or removes the panel of a breach. The wide shadow map is drawn again. */
  setPanel(breach: number, standing: boolean): void {
    for (const p of this.panels) if (p.breach === breach) p.mesh.visible = p.shadow.visible = standing;
    this.shadows.farDirty = true;
  }

  /** A short flash of light, for example a muzzle or an explosion. */
  flash(x: number, y: number, z: number, color: readonly [number, number, number], power: number, reach: number, seconds: number): void {
    let i = 0;
    for (let k = 1; k < POINT_LIGHTS; k++) if (this.lights[k]!.life < this.lights[i]!.life) i = k;
    const l = this.lights[i]!;
    l.life = l.max = seconds;
    l.reach = reach;
    l.power.set(color[0] * power, color[1] * power, color[2] * power);
    ((this.mats.shared.uPL!.value as THREE.Vector4[])[i]!).set(x, y, z, reach);
  }

  resize(w: number, h: number, dpr: number): void {
    const p = Math.min(dpr, this.q.maxPixelRatio);
    this.r.setPixelRatio(p);
    this.r.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.post.resize(w * p * this.scale, h * p * this.scale);
    this.mirror?.setSize(Math.max(16, Math.floor(this.post.width * this.q.mirror)), Math.max(16, Math.floor(this.post.height * this.q.mirror)));
    if (this.ground) ((this.ground.material as THREE.ShaderMaterial).uniforms.uMirrorRes!.value as THREE.Vector2).set(1 / this.post.width, 1 / this.post.height);
  }

  /** Builds everything around a point at once, used behind the loading screen. */
  warm(x: number, z: number): void {
    this.stream(x, z, true);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    for (let i = 0; i < 4; i++) this.dunes.update(this.camera.position, this.camera, 400);
    this.scatter.update(this.camera.position);
  }

  /** After a jump in place, hour or weather nothing of the old picture may linger: neither the exposure nor what shiny things mirror. */
  cut(): void {
    this.envReady = false;
    this.envFace = 0;
    this.post.cut();
  }

  /** Lets the next picture build the programs of everything that is only seen now and then. */
  prime(): void {
    this.air.prime();
    this.lamps.prime();
  }

  /** Builds the shaders of something new before it is seen for the first time, beside the running pictures. */
  async build(o: THREE.Object3D): Promise<void> {
    const { r } = this;
    const before = r.getRenderTarget();
    // They depend on where the picture goes to.
    r.setRenderTarget(this.post.hdr);
    const done = r.extensions.has('KHR_parallel_shader_compile') ? r.compileAsync(o, this.camera, this.scene) : r.compile(o, this.camera, this.scene);
    r.setRenderTarget(before);
    await done;
  }

  render(dt: number): void {
    const { r, camera } = this;
    this.time += dt;
    this.frame++;
    r.info.reset();
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    camera.getWorldDirection(this.look);
    const eye = camera.position;
    this.sky.update(this.hour, this.weather, this.wet, this.rain, this.time);
    this.stream(eye.x, eye.z);
    this.dunes.update(eye, camera, this.q.tier === 2 ? 3 : 2);
    this.scatter.update(eye);
    // Small parts of far away blocks are left out, for the eye and for the shadows.
    const outside = Math.max(Math.abs(eye.x), Math.abs(eye.z)) > CORE_HALF + this.q.propsM;
    const shadowReach = this.q.shadows[this.q.shadows.length - 1]!.half + CHUNK;
    for (const c of this.chunks) {
      const d = Math.hypot(Math.max(0, Math.abs(eye.x - c.x) - CHUNK / 2), Math.max(0, Math.abs(eye.z - c.z) - CHUNK / 2));
      c.show = !outside && d < this.q.propsM;
      c.farShadow.visible = c.show && d < shadowReach;
    }
    this.lights.forEach((l, i) => {
      l.life = Math.max(0, l.life - dt);
      const k = l.max > 0 ? l.life / l.max : 0;
      (this.mats.shared.uPC!.value as THREE.Vector3[])[i]!.copy(l.power).multiplyScalar(k * k);
      if (l.life <= 0) (this.mats.shared.uPL!.value as THREE.Vector4[])[i]!.w = 0;
    });
    for (const c of this.chunks) c.far.visible = c.show;
    this.dunes.main.visible = false;
    this.shadows.update(r, eye, this.look, this.sky.state.dir, this.frame);
    this.lamps.light(r, this.shadows.scene, this.sky.state, eye, this.frame);
    this.drawEnv(eye);
    if (this.mirror) this.drawMirror();
    r.autoClear = false;
    for (const f of this.before) f(r);
    // The main view uses the near version where there is one.
    for (const c of this.chunks) c.far.visible = c.show && !c.near;
    this.dunes.main.visible = true;
    this.dunes.wide.visible = false;
    r.setRenderTarget(this.post.hdr);
    r.autoClear = false;
    r.clear();
    r.render(this.scene, camera);
    this.stats.calls = r.info.render.calls;
    this.stats.triangles = r.info.render.triangles;
    this.stats.chunks = this.chunks.filter((c) => c.near).length;
    this.stats.scale = this.scale;
    this.stats.tiles = this.dunes.count;
    this.stats.objects = this.scatter.visible;
    this.drawAir(dt);
    this.post.finish(camera, dt, this.time, this.sky.state.night);
  }

  /** Beams, glare, smoke and fire over the finished world, in half of its size. */
  private drawAir(dt: number): void {
    const { air, lamps, camera, post, look } = this;
    air.update(this.still ? 0 : dt, camera.position, look, WIND);
    lamps.look(this.r, this.cars, camera, this.sky.state, post.hdr.depthTexture, post.width, post.height);
    if (!lamps.seen && !air.seen) return;
    air.depth.value = post.hdr.depthTexture;
    air.clip.value.set(post.width >> 1, post.height >> 1, camera.near, camera.far);
    post.drawAir((r) => {
      if (lamps.seen) r.render(lamps.air, camera);
      if (air.seen) r.render(air.scene, camera);
    });
  }

  /** Surroundings as seen from the street, for reflections. One face per frame; the finished set is swapped in. */
  private drawEnv(eye: THREE.Vector3): void {
    const { r } = this;
    const run = (): void => {
      const rt = this.env[1 - this.envAt]!;
      if (this.envFace === 0) this.envCam.position.set(eye.x, Math.max(1.4, eye.y), eye.z);
      this.envCam.updateMatrixWorld();
      rt.texture.generateMipmaps = this.envFace === 5;
      const old = this.mats.shared.uEnvP!.value as THREE.Vector2;
      const k = old.x;
      if (!this.envReady) old.x = 0;
      r.setRenderTarget(rt, this.envFace);
      r.autoClear = false;
      r.clear();
      this.sky.disc.value = 0;
      r.render(this.scene, this.envCam.children[this.envFace] as THREE.PerspectiveCamera);
      this.sky.disc.value = 1;
      old.x = k;
      if (++this.envFace === 6) {
        this.envFace = 0;
        this.envAt = 1 - this.envAt;
        this.mats.shared.uEnv!.value = this.env[this.envAt]!.texture;
        this.envReady = true;
      }
    };
    if (!this.envReady) {
      this.mats.shared.uEnv!.value = this.env[this.envAt]!.texture;
      for (let i = 0; i < 6; i++) run();
    } else if (this.frame % this.q.envEvery === 0) run();
    r.setRenderTarget(null);
  }

  /** The street mirrored at ground level, seen in puddles. */
  private drawMirror(): void {
    const { r, camera, mirrorCam } = this;
    if (camera.position.y < 0.05) return;
    mirrorCam.projectionMatrix.copy(camera.projectionMatrix);
    mirrorCam.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    // Reflect at y = 0, then turn the picture upside down so that triangles keep their winding.
    const m = mirrorCam.matrixWorld.copy(camera.matrixWorld);
    const e = m.elements;
    e[1] = -e[1]!;
    e[5] = -e[5]!;
    e[9] = -e[9]!;
    e[13] = -e[13]!;
    e[4] = -e[4]!;
    e[5] = -e[5]!;
    e[6] = -e[6]!;
    mirrorCam.matrixAutoUpdate = false;
    mirrorCam.matrixWorldAutoUpdate = false;
    mirrorCam.matrix.copy(m);
    mirrorCam.matrixWorldInverse.copy(m).invert();
    const v = this.ground.visible;
    this.ground.visible = false;
    r.setRenderTarget(this.mirror);
    r.autoClear = false;
    r.clear();
    r.render(this.scene, mirrorCam);
    this.ground.visible = v;
    r.setRenderTarget(null);
  }
}
/** Metres per second that smoke drifts with the wind. */
const WIND = [WIND_DIR[0] * 0.7, WIND_DIR[1] * 0.7] as const;
