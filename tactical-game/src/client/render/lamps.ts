import * as THREE from 'three';
import type { Drive } from '../../shared/drive.ts';
import { lampsOn } from '../../shared/drive.ts';
import { clamp, lerp } from '../../shared/math.ts';
import type { Car } from './cars.ts';
import type { Materials } from './materials.ts';
import type { Quality } from './quality.ts';
import type { LightState } from './sky.ts';

/** Where the lamps sit in the axes of a vehicle, metres: half the way between left and right, height, along (front towards -z). Measured on the model. */
export const LAMPS = {
  pickup: { head: { x: 0.583, y: 0.937, z: -2.345 }, tail: { x: 0.838, y: 1.09, z: 2.72 } },
} as const satisfies Record<string, Record<'head' | 'tail', { x: number; y: number; z: number }>>;
type Place = (typeof LAMPS)[keyof typeof LAMPS];

/** How far the beams are followed, metres. */
const REACH = 110;
/** Edges of the depth map: metres to the side, up and down for every metre ahead. */
const SIDE = 1.02;
const UP = 0.14;
const DOWN = -0.5;
/** Shapes that only the lamps see: vehicles on their way are left out of the lasting shadow map of the village, and are drawn here. */
export const BEAM_LAYER = 6;
/** Most sprites in one picture: for each vehicle two front lamps with three reflections in the glass of the camera, and two rear lamps. */
const SPRITES = 32;

/** Seconds until a lamp has come on or gone out. */
const FADE = { on: 0.09, off: 0.16 } as const;
/** A lamp follows its switch within a moment. */
export function glow(now: number, want: number, dt: number): number {
  return now < want ? Math.min(want, now + dt / FADE.on) : Math.max(want, now - dt / FADE.off);
}
/**
 * Strength of one beam. A compromise: the nights here are far brighter than real ones so that they stay playable, and the lamps are matched to them.
 * lit: 0-1, night: 0 by day, 1 in the dark.
 */
export function power(lit: number, night: number): number {
  return lit * lit * lerp(16, 560, clamp(night, 0, 1) ** 1.3);
}

/**
 * Light that the road ahead throws back into the cabin. It is far less in reality, but then hands and wheel would be black next to the bright road.
 * Returned as shares of the light of the sky and of the street lamps, which make up the light around a vehicle: together they are white.
 */
export function road(lit: number, night: number, sky: { x: number; y: number; z: number }, lamp: { x: number; y: number; z: number }, out: THREE.Vector3): THREE.Vector3 {
  const e = power(lit, night) * ROAD;
  const det = sky.x * lamp.z - lamp.x * sky.z;
  const a = (lamp.z - lamp.x) / det;
  const b = (sky.x - sky.z) / det;
  // By day there are no street lamps, and the light of the sun leaves nothing to see of all this.
  return Math.abs(det) > 1e-7 && a >= 0 && b >= 0 ? out.set(a * e, 0, b * e) : out.set(e / Math.max(sky.x, sky.y, sky.z, 1e-3), 0, 0);
}
const ROAD = 0.0006;

/** Brightness of the lamps of a vehicle, 0-1 each: head lamps, rear and brake lamps, reversing lamps. */
export interface Lit {
  lit: number;
  tail: number;
  back: number;
}
/** What the rear lamps show while nobody brakes. */
const TAIL = 0.2;
/**
 * Lamps hang on the engine: they come on when it runs, not while the starter turns, and go out when it stalls or the driver gets out.
 * Returns the vehicle whose beams light the world: of all that have them on the one nearest to the eye.
 */
export function wire<T extends Lit>(drives: readonly Drive[], cars: readonly T[], eye: { x: number; z: number }, dt: number): T | null {
  let best: T | null = null;
  let bestD = Infinity;
  for (const d of drives) {
    const c = cars[d.id];
    if (!c) continue;
    const on = lampsOn(d);
    if (!on && c.lit + c.tail + c.back === 0) continue;
    c.lit = glow(c.lit, on ? 1 : 0, dt);
    // In P nobody has to stand on the brake.
    c.tail = glow(c.tail, on ? (d.brake > 0.04 && d.gear !== 0 ? 1 : TAIL) : 0, dt);
    c.back = glow(c.back, on && d.gear < 0 ? 1 : 0, dt);
    const far = Math.hypot(d.at.x - eye.x, d.at.z - eye.z);
    if (c.lit > 0 && far < bestD) {
      best = c;
      bestD = far;
    }
  }
  return best;
}

const RAY = /* glsl */ `
out vec3 vD;
void main() {
  // Way of the ray for every metre along the axis of the view.
  vec4 v = inverse(projectionMatrix) * vec4(position.xy, 1., 1.);
  vD = (v.xyz / -v.z) * mat3(viewMatrix);
  gl_Position = vec4(position.xy, 0., 1.);
}`;
/** The beams in dusty, damp or clear air. The way of the eye through them is walked in steps that lie close together where the lamps are near. */
const HAZE = /* glsl */ `
uniform sampler2D uDepth;
uniform sampler2D uNoise;
uniform vec4 uClip;          // near, far, gain, 1 = drifting clouds in the air
in vec3 vD;
out vec4 o;
/** Keeps the part of the ray where s + t * r is positive. */
void keep(float s, float r, inout vec2 t) {
  if (abs(r) < 1e-6) { if (s < 0.) t.y = -1.; }
  else if (r > 0.) t.x = max(t.x, -s / r);
  else t.y = min(t.y, -s / r);
}
void main() {
  float d = texelFetch(uDepth, ivec2(gl_FragCoord.xy) * 2, 0).r;
  float l = length(vD);
  vec3 v = vD / l;
  vec2 t = vec2(0., 160.);
  // The weapon in front of the eye hides nothing here, it is laid over the picture later.
  if (d > .0405) t.y = min(t.y, l * uClip.x * uClip.y / (uClip.y - d * (uClip.y - uClip.x)));
  vec3 a = (uHM * vec4(cameraPosition, 1.)).xyz, k = mat3(uHM) * v;
  keep(a.z - .06, k.z, t);
  keep(70. - a.z, -k.z, t);
  keep(.08 * a.z + .03 - a.y, .08 * k.z - k.y, t);
  keep(a.z + uHL.y - a.x, k.z - k.x, t);
  keep(a.z + uHL.y + a.x, k.z + k.x, t);
  if (t.y <= t.x) discard;
  float b = -dot(a, k), D = max(length(a + k * b), .2);
  float h0 = atan(t.x - b, D), h1 = atan(t.y - b, D);
  float n = ign(gl_FragCoord.xy), sum = 0.;
  for (int i = 0; i < STEPS; i++) {
    float h = mix(h0, h1, (float(i) + n) / float(STEPS));
    float c = cos(h), s = b + D * tan(h);
    vec3 q = a + k * s;
    // The upper edge of the light is softer in the air than on a wall.
    vec2 f = beams(q, .03);
    if (f.x + f.y <= 0.) continue;
    vec3 P = cameraPosition + v * s;
    float lit = headFree(P);
    if (lit <= 0.) continue;
    float r2 = dot(q, q), r = sqrt(r2);
    float air = uFogP.x + uFogP.w * exp(-uFogP.y * max(P.y, 0.));
    // Slow clouds, so that the light does not stand in the air like glass.
    if (uClip.w > 0.) air *= .45 + 1.1 * texture(uNoise, P.xz * .055 + vec2(P.y * .13, 0.) - WIND * uAir.w * .035).r;
    // Fine dust and drops throw most of the light on ahead, and some of it everywhere. The driver, behind the lamps, gets the least of it.
    float mu = -dot(q, k) / r;
    float ahead = .64 / pow(1.36 - 1.2 * mu, 1.5);
    // Thick air glows brighter than clear air, but not so much that nothing is seen through it any more.
    float bright = .00275 * pow(air / .00275, .6);
    sum += (f.x + f.y) * lit * bright * (.2 + .5 * ahead) * D / (c * c * (r2 + .6)) * exp(-(s + r) * air);
  }
  o = vec4(HEAD_COL * min(sum * (h1 - h0) / float(STEPS) * uHL.x * .25 * uClip.z, 12.), 1.);
}`;
/** The steps begin at a different place in every pixel. The mean of sixteen neighbours that look as far as this one is smooth. */
const SMOOTH = /* glsl */ `
uniform sampler2D uRaw;
uniform sampler2D uDepth;
uniform vec4 uClip;
in vec3 vD;
out vec4 o;
float metres(ivec2 c) { float d = texelFetch(uDepth, c * 2, 0).r; return uClip.x * uClip.y / (uClip.y - d * (uClip.y - uClip.x)); }
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy), m = textureSize(uRaw, 0) - 1;
  float z = metres(c), w = 0.;
  vec3 a = vec3(0.);
  for (int y = -2; y <= 1; y++) for (int x = -2; x <= 1; x++) {
    ivec2 q = clamp(c + ivec2(x, y), ivec2(0), m);
    float k = 1. / (.05 + abs(metres(q) - z) / z);
    a += texelFetch(uRaw, q, 0).rgb * k;
    w += k;
  }
  o = vec4(a / w, 1.);
}`;

const FLARE_VERTEX = /* glsl */ `
in vec4 aAt;                 // place, distance to the eye
in vec4 aGlow;               // colour, size against the height of the picture
in vec4 aKind;               // 0 = glow, 1 = reflection inside of the lens, place on the line through the middle, turn, radius of the lamp
uniform sampler2D uDepth;
uniform vec4 uClip;          // near, far, height by width, height of the picture
out vec2 vQ;
flat out vec3 vC;
flat out vec2 vK;
void main() {
  vec4 c = projectionMatrix * viewMatrix * vec4(aAt.xyz, 1.);
  vec2 n = c.xy / max(c.w, 1e-3);
  gl_Position = vec4(2., 2., 2., 1.);
  vQ = position.xy;
  vC = vec3(0.);
  vK = aKind.xz;
  if (c.w < .3 || max(abs(n.x), abs(n.y)) > 1.1) return;
  // How much of the lamp the eye sees.
  float r = max(projectionMatrix[1][1] * aKind.w / c.w * .5, 1.5 / uClip.w), seen = 0.;
  for (int i = 0; i < 9; i++) {
    float a = float(i) * 2.39996, w = sqrt(float(i) / 9.) * r;
    float d = textureLod(uDepth, n * .5 + .5 + vec2(cos(a) * uClip.z, sin(a)) * w, 0.).r;
    seen += d > .0405 && uClip.x * uClip.y / (uClip.y - d * (uClip.y - uClip.x)) > c.w - .3 ? 1. : 0.;
  }
  vC = aGlow.rgb * seen / 9. * smoothstep(1.1, .98, max(abs(n.x), abs(n.y)));
  if (dot(vC, vec3(1.)) < 1e-4) return;
  vec2 at = aKind.x > .5 ? n * aKind.y : n;
  gl_Position = vec4(at + position.xy * aGlow.w * vec2(uClip.z, 1.) * 2., 0., 1.);
}`;
const FLARE_FRAGMENT = /* glsl */ `
in vec2 vQ;
flat in vec3 vC;
flat in vec2 vK;
out vec4 o;
void main() {
  float r = length(vQ);
  if (r >= 1.) discard;
  float rim = (1. - r) * (1. - r);
  if (vK.x > .5) {
    // A pale disc with a brighter edge.
    o = vec4(vC * smoothstep(1., .82, r) * (.3 + .7 * r * r * r), 1.);
    return;
  }
  float a = atan(vQ.y, vQ.x) + vK.y;
  // Fine scratches and the edges of the eyelids draw a few thin rays.
  float rays = pow(abs(cos(a * 2.)), 90.) + .6 * pow(abs(cos(a * 3. + 1.1)), 140.) + .35 * pow(abs(cos(a * 5. + .4)), 60.);
  float g = 2.6 * exp(-r * r * 160.) + .034 / (r * r * 9. + .03) * rim + rays * .16 * exp(-r * 6.5) * rim;
  o = vec4(vC * g, 1.);
}`;

/**
 * Head lamps of the vehicle that is being driven: they light everything in front of it, throw shadows, show their way through the air and dazzle whoever looks into them.
 * One vehicle at a time lights the world, the one nearest to the eye. The lamps of all others glow.
 */
export class HeadLamps {
  /** Vehicle whose lamps are on. */
  car: Car | null = null;
  /** Beams in the air, drawn into the half size picture of Post. */
  readonly air = new THREE.Scene();
  readonly haze: THREE.ShaderMaterial;
  readonly smooth: THREE.ShaderMaterial;
  readonly flare: THREE.ShaderMaterial;
  private readonly walk = new THREE.Scene();
  private readonly raw = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  private readonly beam: THREE.Mesh;
  private readonly sprites: THREE.Mesh;
  private readonly geo = new THREE.InstancedBufferGeometry();
  private readonly at: THREE.InstancedBufferAttribute;
  private readonly glow: THREE.InstancedBufferAttribute;
  private readonly kind: THREE.InstancedBufferAttribute;
  private readonly mats: Materials;
  private readonly rt: THREE.WebGLRenderTarget;
  private readonly cam = new THREE.PerspectiveCamera();
  private readonly every: number;
  private readonly hl: THREE.Vector4;
  private last = -9;
  private shown = false;
  private first = false;

  constructor(mats: Materials, q: Quality) {
    this.mats = mats;
    const w = q.tier === 0 ? 512 : 1024;
    this.every = q.tier === 2 ? 1 : 2;
    const depth = new THREE.DepthTexture(w, w / 2, THREE.UnsignedIntType);
    depth.format = THREE.DepthFormat;
    depth.compareFunction = THREE.LessEqualCompare;
    depth.minFilter = depth.magFilter = THREE.LinearFilter;
    this.rt = new THREE.WebGLRenderTarget(w, w / 2, { depthTexture: depth, generateMipmaps: false, format: THREE.RedFormat, type: THREE.UnsignedByteType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.hl = mats.shared.uHL!.value as THREE.Vector4;
    this.hl.set(0, 0.5, 1 / REACH, ((2 * SIDE) / w) * 2.2);
    const n = 0.12;
    this.cam.projectionMatrix.makePerspective(-SIDE * n, SIDE * n, UP * n, DOWN * n, n, REACH);
    this.cam.projectionMatrixInverse.copy(this.cam.projectionMatrix).invert();
    this.cam.matrixAutoUpdate = this.cam.matrixWorldAutoUpdate = false;
    this.cam.layers.set(2);
    this.cam.layers.enable(BEAM_LAYER);

    const flat = new THREE.BufferGeometry();
    flat.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    // Light is added, the share of the world that shows through stays as it is.
    const add = { transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor } as const;
    const depthU = { value: null };
    const clip = { value: new THREE.Vector4() };
    this.haze = mats.lit(RAY, HAZE, { uDepth: depthU, uClip: clip }, { depthTest: false, depthWrite: false, defines: { STEPS: String([8, 10, 16][q.tier]) } });
    this.smooth = mats.lit(RAY, SMOOTH, { uRaw: { value: this.raw.texture }, uDepth: depthU, uClip: clip }, add);
    const rays = new THREE.Mesh(flat, this.haze);
    rays.frustumCulled = false;
    this.walk.add(rays);
    this.beam = new THREE.Mesh(flat, this.smooth);
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    const row = (name: string): THREE.InstancedBufferAttribute => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(SPRITES * 4), 4);
      a.setUsage(THREE.DynamicDrawUsage);
      this.geo.setAttribute(name, a);
      return a;
    };
    this.at = row('aAt');
    this.glow = row('aGlow');
    this.kind = row('aKind');
    this.flare = mats.lit(FLARE_VERTEX, FLARE_FRAGMENT, { uDepth: { value: null }, uClip: { value: new THREE.Vector4() } }, add);
    this.sprites = new THREE.Mesh(this.geo, this.flare);
    this.beam.frustumCulled = this.sprites.frustumCulled = false;
    this.sprites.renderOrder = 1;
    this.air.add(this.beam, this.sprites);
  }

  /** The beams light the world in this picture. */
  get on(): boolean {
    return this.hl.x > 0;
  }
  /** There is something to draw in the air. */
  get seen(): boolean {
    return this.shown;
  }

  /** The next picture draws beams and glare without anything being seen, so that the first ignition does not have to wait for their programs. */
  prime(): void {
    this.first = true;
  }

  /** Before anything is drawn with their light: strength, axes and the depth map. shapes: everything that throws shadows. */
  light(r: THREE.WebGLRenderer, shapes: THREE.Scene, sky: LightState, eye: THREE.Vector3, frame: number): void {
    const { car, hl, cam, mats: { shared } } = this;
    const place = car && placeOf(car);
    hl.x = car && place ? power(car.lit, sky.night) : 0;
    if (!car || !place || hl.x <= 0) {
      hl.x = 0;
      this.last = -9;
      return;
    }
    if (V.setFromMatrixPosition(car.group.matrixWorld).distanceTo(eye) > REACH * 2) {
      hl.x = 0;
      return;
    }
    hl.y = place.head.x;
    cam.matrixWorld.copy(car.group.matrixWorld).multiply(M.makeTranslation(0, place.head.y, place.head.z));
    // Ahead is -z for a camera and +z for the lamps.
    (shared.uHM!.value as THREE.Matrix4).makeScale(1, 1, -1).multiply(M.copy(cam.matrixWorld).invert());
    if (frame - this.last < this.every) return;
    this.last = frame;
    cam.matrix.copy(cam.matrixWorld);
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    (shared.uHT!.value as THREE.Matrix4).copy(BIAS).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    const old = r.getRenderTarget();
    const mine = car.shadow.visible;
    // The lamps sit inside of the shape of their own vehicle.
    car.shadow.visible = false;
    r.setRenderTarget(this.rt);
    r.clear();
    r.render(shapes, cam);
    r.setRenderTarget(old);
    // Not before the first drawing: a map without content cannot be read.
    shared.uHS!.value = this.rt.depthTexture;
    car.shadow.visible = mine;
  }

  /** After the world is drawn: the beams in the air, and how bright each lamp looks from here. depth: of the finished picture, width and height: its size in pixels. */
  look(r: THREE.WebGLRenderer, cars: readonly Car[], camera: THREE.PerspectiveCamera, sky: LightState, depth: THREE.Texture | null, width: number, height: number): void {
    const { hl } = this;
    let n = 0;
    const eye = camera.position;
    const put = (x: number, y: number, z: number, d: number, c: readonly [number, number, number], k: number, size: number, ghost: number, radius: number): void => {
      if (n >= SPRITES || k < 0.002) return;
      this.at.setXYZW(n, x, y, z, d);
      this.glow.setXYZW(n, c[0] * k, c[1] * k, c[2] * k, size);
      this.kind.setXYZW(n, ghost ? 1 : 0, ghost, 0.35, radius);
      n++;
    };
    // By day the pupil is small, the same lamp dazzles far less.
    const dazzle = lerp(0.16, 1, sky.night);
    for (const c of cars) {
      if (c.lit <= 0 && c.tail <= 0) continue;
      const place = placeOf(c);
      const m = c.group.matrixWorld;
      if (!place || V.setFromMatrixPosition(m).distanceTo(eye) > 260) continue;
      E.copy(eye).applyMatrix4(M.copy(m).invert());
      for (const side of [-1, 1]) {
        const { head, tail } = place;
        const ahead = head.z - E.z;
        if (c.lit > 0 && ahead > 0.1) {
          // From above the edge of the beam a lamp is only bright, below it it blinds.
          const a = (E.x - side * head.x) / ahead;
          const b = (E.y - head.y) / ahead;
          const d = Math.hypot(a, b, 1) * ahead;
          const k = c.lit * (0.09 * Math.max(0, 1 - Math.hypot(a, b) / 2.6) + dipped(a, b));
          const seen = (k * 900) / (d * d + 900);
          P.set(side * head.x, head.y, head.z - 0.02).applyMatrix4(m);
          put(P.x, P.y, P.z, d, WHITE, dazzle * Math.sqrt(seen) * 1.5, clamp(0.05 + 0.3 * Math.sqrt(seen), 0.03, 0.34), 0, 0.045);
          for (const [on, size, tint, share] of GHOSTS) put(P.x, P.y, P.z, d, tint, dazzle * k * share * (400 / (d * d + 400)), size, on, 0.045);
        }
        const behind = E.z - tail.z;
        if (c.tail > 0 && behind > 0.1) {
          const d = Math.hypot(E.x - side * tail.x, E.y - tail.y, behind);
          const k = c.tail * Math.max(0, behind / d);
          P.set(side * tail.x, tail.y, tail.z + 0.03).applyMatrix4(m);
          put(P.x, P.y, P.z, d, RED, dazzle * k * 0.5, 0.035 + 0.05 * k, 0, 0.05);
        }
      }
    }
    const { first } = this;
    this.first = false;
    if (first && n === 0) for (const a of [this.at, this.glow, this.kind]) a.setXYZW(0, 0, 0, 0, 0);
    if (first) n = Math.max(n, 1);
    this.geo.instanceCount = n;
    this.sprites.visible = n > 0;
    if (n > 0)
      for (const a of [this.at, this.glow, this.kind]) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, n * 4);
        a.needsUpdate = true;
      }
    // By day the light of the sun drowns the beams.
    this.beam.visible = hl.x > 24 || first;
    this.shown = n > 0 || this.beam.visible;
    if (!this.shown) return;
    this.haze.uniforms.uDepth!.value = this.flare.uniforms.uDepth!.value = depth;
    (this.haze.uniforms.uClip!.value as THREE.Vector4).set(camera.near, camera.far, GAIN, this.mats.tier.rich ? 1 : 0);
    (this.flare.uniforms.uClip!.value as THREE.Vector4).set(camera.near, camera.far, 1 / camera.aspect, height);
    if (!this.beam.visible) return;
    this.raw.setSize(width >> 1, height >> 1);
    r.setRenderTarget(this.raw);
    r.clear();
    r.render(this.walk, camera);
    r.setRenderTarget(null);
  }
}
/** The beams are shown stronger than this air would show them. */
const GAIN = 3.4;
const WHITE = [0.96, 0.98, 1] as const;
const RED = [1, 0.035, 0.02] as const;
/** Reflections between the lenses of the camera: place on the line from the lamp through the middle of the picture, size, colour, strength. */
const GHOSTS: readonly (readonly [number, number, readonly [number, number, number], number])[] = [[-0.38, 0.05, [0.35, 0.7, 0.5], 0.05], [-0.74, 0.1, [0.6, 0.45, 0.3], 0.03], [0.42, 0.03, [0.35, 0.5, 0.85], 0.05]];

const placeOf = (c: Car): Place | undefined => (LAMPS as Record<string, Place>)[c.o.model];
const step = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** The same pattern as dipped() in glsl.ts. */
export function dipped(a: number, b: number): number {
  const e = b + 0.011 - clamp(a * 0.268, 0, 0.045);
  const low = Math.min(e, 0);
  return (1 - step(-0.009, 0.013, e)) * (0.62 * Math.exp(low * 20 - a * a * 24) + 0.38 * Math.exp(low * 7 - a * a * 3)) * (1 - step(0.7, 1, Math.abs(a))) * step(-0.95, -0.6, b);
}
const BIAS = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
const M = new THREE.Matrix4();
const V = new THREE.Vector3();
const E = new THREE.Vector3();
const P = new THREE.Vector3();
