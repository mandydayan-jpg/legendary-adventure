import * as THREE from 'three';
import { CORE_HALF, MAP_HALF } from '../../shared/config.ts';
import { WIND_DIR } from '../../shared/terrain.ts';
import { LIGHTING, LIGHT_UNIFORMS } from './glsl.ts';

export const POINT_LIGHTS = 4;
/** Places in the table of tiling materials. */
export const MAX_LAYERS = 36;

/** Uniforms used by every lit material. One object, shared by reference. */
export interface Shared {
  [k: string]: THREE.IUniform;
}
export function sharedUniforms(): Shared {
  const v3 = (): THREE.IUniform => ({ value: new THREE.Vector3() });
  const v4 = (x = 0, y = 0, z = 0, w = 0): THREE.IUniform => ({ value: new THREE.Vector4(x, y, z, w) });
  return {
    uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.4) }, uSunCol: v3(), uSkyZen: v3(), uSkyHor: v3(), uBounceCol: v3(), uLampCol: v3(), uKey: v4(),
    uFogCol: v3(), uFogSun: v3(), uFogP: v4(0, 0.1, 0.9, 0), uAir: v4(), uEnv: { value: null }, uEnvP: { value: new THREE.Vector2(1, 6) },
    uSh0: { value: null }, uSh1: { value: null }, uSh2: { value: null }, uShM0: { value: new THREE.Matrix4() }, uShM1: { value: new THREE.Matrix4() }, uShM2: { value: new THREE.Matrix4() },
    uShT: v4(1, 1, 1, 0.02), uShN: v4(),
    uPL: { value: Array.from({ length: POINT_LIGHTS }, () => new THREE.Vector4()) }, uPC: { value: Array.from({ length: POINT_LIGHTS }, () => new THREE.Vector3()) },
    uHM: { value: new THREE.Matrix4() }, uHT: { value: new THREE.Matrix4() }, uHL: v4(), uHS: { value: null },
    uNoise: { value: null }, uWide: { value: null },
  };
}

export interface ShaderTier {
  shadowMaps: number;
  taps: number;
  /** Extra texture reads against visible tiling, puddle ripples and the mirrored view. */
  rich: boolean;
  mirror: boolean;
}

const DECODE = /* glsl */ `
#define MAX_SKY 1.25
#define MAX_SUN .8
#define MAX_LAMP 2.2
/** Light in the open country: sky above, sun and sky thrown back by the sand below. Same formula as openLight in city.ts. */
vec3 openLight(vec3 N) {
  float down = .5 - .5 * N.y;
  return vec3(1. - down * .65, dot(uKey, vec4(.326, .788, .788, .326)) * .35 * down, 0.);
}
`;

/** Ambient light of parts by where they stand: baked per vertex, one light cube for something that moves or one per instance, or open country. w = own occlusion. */
const PART_LIGHT = /* glsl */ `
#if defined(OPEN_AIR)
vec4 partLight(vec3 N) { return vec4(openLight(N), 1.); }
#elif defined(PROBE)
uniform vec3 uProbe[6];
vec4 partLight(vec3 N) {
  vec3 w = N * N;
  return vec4(w.x * uProbe[N.x > 0. ? 0 : 1] + w.y * uProbe[N.y > 0. ? 2 : 3] + w.z * uProbe[N.z > 0. ? 4 : 5], 1.);
}
#elif defined(CUBES)
// Many things with a light cube each: one row per thing, per side sky, four places of the sun and lamps, and at the end its paint.
uniform highp sampler2D uCubes;
in float aRow;
vec3 cubeSide(int f) {
  vec4 a = texelFetch(uCubes, ivec2(f * 2, int(aRow + .5)), 0);
  vec2 b = texelFetch(uCubes, ivec2(f * 2 + 1, int(aRow + .5)), 0).xy;
  return vec3(a.x, dot(vec4(a.yzw, b.x), uKey), b.y);
}
vec4 partLight(vec3 N) {
  vec3 w = N * N;
  return vec4(w.x * cubeSide(N.x > 0. ? 0 : 1) + w.y * cubeSide(N.y > 0. ? 2 : 3) + w.z * cubeSide(N.z > 0. ? 4 : 5), 1.);
}
#elif defined(SHARES)
// Inside of a vehicle: share of the light on each of its sides that comes through the windows to this place, and some that is everywhere.
uniform vec3 uSide[6];
uniform float uEvery;
in vec4 aIn0;
in vec4 aIn1;
vec4 partLight(vec3 N) {
  vec4 a = aIn0 * aIn0 + uEvery / 6.;
  vec2 b = aIn1.xy * aIn1.xy + uEvery / 6.;
  return vec4(a.x * uSide[0] + a.y * uSide[1] + a.z * uSide[2] + a.w * uSide[3] + b.x * uSide[4] + b.y * uSide[5], 1.);
}
#else
in vec4 aL0;
in vec4 aL1;
vec4 partLight(vec3 N) {
  vec4 a = aL0 * aL0;
  vec2 b = aL1.xy * aL1.xy;
  return vec4(a.x * MAX_SKY, dot(vec4(a.yzw, b.x), uKey) * MAX_SUN, b.y * MAX_LAMP, aL1.z);
}
#endif
#if defined(USE_INSTANCING)
#define WORLD (modelMatrix * instanceMatrix)
#define TURN(n) normalize(mat3(modelMatrix) * (mat3(instanceMatrix) * (n)))
#elif defined(PROBE) || defined(SHARES)
#define WORLD modelMatrix
#define TURN(n) normalize(mat3(modelMatrix) * (n))
#else
#define WORLD modelMatrix
#define TURN(n) (n)
#endif
`;
export type LightMode = 'BAKED' | 'OPEN_AIR' | 'PROBE' | 'CUBES' | 'SHARES';
const modeDef = (m: LightMode): Record<string, string> => (m === 'BAKED' ? {} : { [m]: '1' });

const DRIFT = /* glsl */ `
/** Thin sand that the wind leaves along walls, kerbs and everything that stands on the ground: thickness and slope. */
uniform sampler2D uDrift;
const vec3 DUST = vec3(.44, .365, .265);
vec3 driftAt(vec2 q) { return texture(uDrift, (q + CORE_HALF) / (2. * CORE_HALF)).rgb; }
/** Dust that clings to upright things near the ground, 0-1. d: thickness of the sand at their foot, y: height, k: noise. */
float dustUp(float d, float y, float k) {
  float low = smoothstep(.05 + .34 * d * (.35 + k), .0, y - .02 * k);
  float high = smoothstep(.35 + .75 * d, .02, y + (k - .5) * .45);
  return clamp(low * (.45 + .5 * d) + high * high * (.16 + .34 * d), 0., .92) * step(-.4, y);
}
`;

/** Reading and mixing scanned ground materials. */
const GROUND_LAYERS = /* glsl */ `
uniform sampler2DArray uC;
uniform sampler2DArray uR;
uniform float uSize[36];
uniform float uMean[36];
uniform sampler2D uNoise;
struct Lay { vec3 c; vec3 n; float h; };
Lay lay(int i, vec2 q, vec2 dx, vec2 dy) {
  float k = 1. / uSize[i];
  Lay o;
  o.c = textureGrad(uC, vec3(q * k, i), dx * k, dy * k).rgb;
  o.n = textureGrad(uR, vec3(q * k, i), dx * k, dy * k).xyz;
#ifdef RICH
  float l2 = dot(textureGrad(uC, vec3(q.yx * k * .213 + .3, i), dy.yx * k * .213, dx.yx * k * .213).rgb, vec3(.3, .6, .1)) / uMean[i];
  o.c *= mix(1., clamp(l2, .6, 1.45), .55);
#endif
  o.h = dot(o.c, vec3(.3, .6, .1)) / uMean[i];
  return o;
}
void over(inout Lay a, Lay b, float w) {
  float k = smoothstep(.36, .64, w + (b.h - a.h) * .14);
  a.c = mix(a.c, b.c, k);
  a.n = mix(a.n, b.n, k);
  a.h = mix(a.h, b.h, k);
}
// Red: metres to the middle of the nearest road / 12, green: gravel, blue: hollows dark and crests bright.
uniform sampler2D uWide;
/** Sand with wind ripples, gravel in the flats between the dunes and packed roads with wheel tracks. */
void openGround(vec2 q, vec3 G, vec2 dx, vec2 dy, out vec3 c, out vec3 N, out float rough, out float ao) {
  vec4 w = texture(uWide, clamp(q / (2. * MAP_HALF) + .5, .0005, .9995));
  vec4 big = texture(uNoise, q * .0061), mid = texture(uNoise, q * .031), fine = texture(uNoise, q * .47);
  float dn = fine.g - .5;
  float rd = w.r * 12.;
  float road = smoothstep(5.2, 3.2, rd + dn * 1.8 + (mid.r - .5) * 1.6);
  float slip = smoothstep(.07, .13, 1. - G.y);
  Lay a = lay(L_SAND, q, dx, dy);
  // Ripples run across the wind and die out on steep faces, on gravel and on roads.
  vec2 rq = vec2(dot(q, vec2(-WIND.y, WIND.x)), dot(q, WIND)) + (big.gb - .5) * vec2(3., 7.);
  vec2 rx = vec2(dot(dx, vec2(-WIND.y, WIND.x)), dot(dx, WIND)), ry = vec2(dot(dy, vec2(-WIND.y, WIND.x)), dot(dy, WIND));
  float rip = smoothstep(.34, .6, mid.r * .45 + big.g * .55) * (1. - slip) * (1. - road) * (1. - smoothstep(.2, .6, w.g));
  if (rip > .02) {
    Lay r = lay(L_RIPPLES, rq, rx, ry);
    vec2 t = r.n.xy * 2. - 1.;
    r.n.xy = (t.x * vec2(-WIND.y, WIND.x) + t.y * WIND) * .5 + .5;
    a.c = mix(a.c, r.c, rip * .75);
    a.n = mix(a.n, r.n, rip);
  }
  a.c *= mix(vec3(.9, .87, .82), vec3(1.1, 1.09, 1.07), big.r);
  float g = w.g + dn * .5;
  if (g > .25) {
    Lay d = lay(mid.g > .52 ? L_GRAVEL : L_DIRT, q, dx, dy);
    // Blown sand lies between the stones.
    d.c = mix(d.c * vec3(1.5, 1.42, 1.28), a.c, .3 + .3 * fine.r);
    over(a, d, g * .85);
  }
  if (road > .02) {
    Lay p = lay(L_PACKED, q, dx, dy);
    float track = smoothstep(.36, .12, abs(abs(rd - 1.95) - .82) + dn * .16) * smoothstep(.3, .8, road);
    p.c *= 1. - .2 * track;
    p.c *= mix(1., 1.1, smoothstep(.9, .2, abs(rd - 1.95)) * (1. - track));
    p.n.xy = mix(p.n.xy, vec2(.5), track * .6);
    over(a, p, road * .92 + dn * .25);
  }
  c = a.c * (.74 + .34 * smoothstep(.12, .85, w.b));
  vec2 nn = (a.n.xy * 2. - 1.) * 1.15;
  N = normalize(vec3(G.x + nn.x, G.y, G.z + nn.y));
  rough = a.n.z;
  ao = clamp(.6 + .8 * w.b, .5, 1.);
}
`;

export class Materials {
  readonly shared = sharedUniforms();
  private readonly head: string;
  private readonly defines: Record<string, string>;
  readonly tier: ShaderTier;
  constructor(tier: ShaderTier) {
    this.tier = tier;
    this.defines = { CORE_HALF: `${CORE_HALF}.`, MAP_HALF: `${MAP_HALF}.`, WIND: `vec2(${WIND_DIR[0].toFixed(5)}, ${WIND_DIR[1].toFixed(5)})`, NPL: String(POINT_LIGHTS), SHADOW_TAPS: String(tier.taps), SHADOW_MAPS: String(tier.shadowMaps) };
    if (tier.rich) this.defines.RICH = '1';
    if (tier.mirror) this.defines.MIRROR = '1';
    this.head = LIGHT_UNIFORMS + DECODE;
  }

  lit(vertexShader: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform>, extra: Partial<THREE.ShaderMaterialParameters> = {}): THREE.ShaderMaterial {
    const { defines, ...rest } = extra;
    return new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: { ...this.shared, ...uniforms },
      defines: { ...this.defines, ...defines },
      vertexShader: this.head + vertexShader,
      fragmentShader: this.head + LIGHTING + fragmentShader,
      ...rest,
    });
  }

  /** Tiling scanned materials on walls, floors, roofs and small parts. */
  level(u: LevelTextures, lightmap: boolean, mode: LightMode = 'BAKED', own: Record<string, THREE.IUniform> = {}): THREE.ShaderMaterial {
    return this.lit(
      /* glsl */ `
in vec4 aMat;
in vec4 aTint;
out vec3 vP;
out vec3 vN;
out vec2 vUv;
flat out ivec2 vLay;
out vec2 vBA;
out vec3 vTint;
#ifdef LM
in vec2 aLm;
out vec2 vLm;
#else
${PART_LIGHT}
out vec3 vLight;
#endif
#ifdef CUBES
out vec2 vOwn;
#endif
void main() {
#ifdef LM
  vec4 w = modelMatrix * vec4(position, 1.);
  vN = normal;
#else
  vec4 w = WORLD * vec4(position, 1.);
  vN = TURN(normal);
#endif
  vP = w.xyz;
  vUv = uv;
  vLay = ivec2(aMat.xy + .5);
  vBA = vec2(aMat.z / 255., 1.);
  vTint = aTint.rgb * 2.;
#ifdef LM
  vLm = aLm;
#else
  vec4 l = partLight(vN);
  vLight = l.xyz;
  vBA.y = l.w;
#ifdef CUBES
  vBA.y = aTint.w;
  // Its own paint and its own place in the pictures of the materials, which stays with it when it moves.
  vec4 self = texelFetch(uCubes, ivec2(12, int(aRow + .5)), 0);
  if (aMat.w > .5) vTint *= self.rgb;
  vOwn = uv * 1.3 + self.w * vec2(17.3, 9.1);
  vUv += self.w * vec2(3.7, 0.);
#endif
#endif
  gl_Position = projectionMatrix * viewMatrix * w;
}`,
      /* glsl */ `
uniform sampler2DArray uC;
uniform sampler2DArray uR;
uniform float uSize[36];
uniform float uMean[36];
uniform sampler2D uNoise;
${DRIFT}
#ifdef LM
uniform sampler2D uL0;
uniform sampler2D uL1;
uniform sampler2D uMask;
in vec2 vLm;
#else
in vec3 vLight;
#endif
in vec3 vP;
in vec3 vN;
in vec2 vUv;
flat in ivec2 vLay;
in vec2 vBA;
in vec3 vTint;
#ifdef CUBES
in vec2 vOwn;
#endif
out vec4 oColor;
void main() {
  vec3 G = normalize(vN);
  if (!gl_FrontFacing) G = -G;
  int A = vLay.x, B = vLay.y;
  vec3 c = texture(uC, vec3(vUv, A)).rgb;
  vec3 n = texture(uR, vec3(vUv, A)).xyz;
  float glass = A == 30 ? 1. : 0.;
  float metal = A == 18 ? .45 : A == 21 ? .2 : 0.;
#ifdef CUBES
  vec2 wq = vOwn;
#else
  vec2 wq = abs(G.y) > .6 ? vP.xz : vec2(vP.x + vP.z, vP.y);
#endif
  vec4 big = texture(uNoise, wq * .031);
#ifdef RICH
  // A second look at a larger scale hides the repeats of the scan.
  float lum0 = dot(texture(uC, vec3(vUv.yx * .273 + .37, A)).rgb, vec3(.3, .6, .1)) / uMean[A];
  c *= mix(1., clamp(lum0, .55, 1.5), .4 * (1. - glass));
#endif
  float lA = dot(c, vec3(.3, .6, .1)) / uMean[A];
  c *= vTint;
  if (A != B && vBA.x > .002) {
    vec2 u2 = vUv * uSize[A] / uSize[B];
    vec3 c2 = texture(uC, vec3(u2, B)).rgb;
    vec3 n2 = texture(uR, vec3(u2, B)).xyz;
    float lB = dot(c2, vec3(.3, .6, .1)) / uMean[B];
    float k = vBA.x + (texture(uNoise, wq * .43).g - .5) * .55 + (lA - lB) * .16;
    float w = smoothstep(.44, .56, k);
    // The top coat breaks off with a dark edge.
    float edge = smoothstep(.36, .5, k) * (1. - smoothstep(.5, .66, k));
    c = mix(c, c2, w) * (1. - .35 * edge);
    n = mix(n, n2, w);
  }
#ifdef LM
  vec3 d0 = texture(uL0, vLm).rgb, d1 = texture(uL1, vLm).rgb;
  d0 *= d0;
  d1 *= d1;
  Baked b = Baked(d0.r * MAX_SKY, dot(vec4(d0.gb, d1.rg), uKey) * MAX_SUN, d1.b * MAX_LAMP);
  vec3 m = texture(uMask, vLm).rgb;
  c *= 1. - .88 * m.r;
  n.z = mix(n.z, .95, m.r);
  c = mix(c, vec3(.42, .35, .26), m.g * .55);
#else
  Baked b = Baked(vLight.x, vLight.y, vLight.z);
#endif
  // Large scale variation, and splashed dirt at the foot of walls.
  if (glass < .5) {
    c *= mix(vec3(.84, .83, .81), vec3(1.13, 1.13, 1.14), big.r);
#if defined(OPEN_AIR) || defined(PROBE)
    float foot = 0.;
#else
    float foot = (1. - smoothstep(.1, 1.25, vP.y + (big.g - .5) * 1.1)) * step(-.1, vP.y) * (1. - abs(G.y));
#endif
    c = mix(c, c * vec3(.72, .6, .46) + vec3(.03, .023, .014), foot * .55);
#if !defined(OPEN_AIR) && !defined(PROBE)
    // Blown sand at the foot of walls and on floors near the street.
    if (vP.y < 1.5) {
      vec4 fine = texture(uNoise, wq * .61);
      float d = driftAt(vP.xz + G.xz * .22).r;
      float up = dustUp(d, vP.y, fine.r * .7 + big.b * .3) * (1. - abs(G.y));
      float flat_ = smoothstep(.45, .7, d + (fine.g - .5) * .5) * step(.7, G.y) * smoothstep(.45, .3, vP.y);
      float k = max(up, flat_ * .85);
      c = mix(c, DUST * (.82 + .36 * fine.b), k);
      n.xy = mix(n.xy, vec2(.5), k * .6);
      n.z = mix(n.z, .95, k);
    }
#endif
  }
  float wet = uAir.x * smoothstep(.22, .6, b.sky) * (.35 + .65 * max(G.y, 0.));
  c *= 1. - .42 * wet * (1. - glass);
  Surf s;
  s.G = G;
  s.N = glass > .5 ? G : bumped(frameOf(G, vP, vUv), n.xy, 1.15 - .5 * wet);
  s.albedo = c;
  s.rough = clamp(mix(n.z, .22, wet * .75), .06, 1.);
  s.metal = metal;
  s.ao = vBA.y;
  oColor = vec4(fog(safe(shade(s, vP, b)), vP), 1.);
}`,
      { uC: u.color, uR: u.relief, uSize: u.size, uMean: u.mean, uL0: u.light0, uL1: u.light1, uMask: u.mask, uDrift: u.drift, ...own },
      { defines: lightmap ? { LM: '1' } : modeDef(mode) },
    );
  }

  /** Streets and lots: four scanned grounds mixed by the painted map, dirt marks and puddles. */
  ground(u: LevelTextures, mirror: THREE.IUniform, layer: (id: string) => number): THREE.ShaderMaterial {
    const defs = groundDefines(layer);
    return this.lit(
      /* glsl */ `
in vec2 aLm;
out vec3 vP;
out vec3 vN;
out vec2 vLm;
void main() {
  vP = position;
  vN = normal;
  vLm = aLm;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.);
}`,
      /* glsl */ `
${GROUND_LAYERS}
${DRIFT}
uniform sampler2D uL0;
uniform sampler2D uL1;
uniform sampler2D uMask;
uniform sampler2D uSplat;
#ifdef MIRROR
uniform sampler2D uMirror;
uniform vec2 uMirrorRes;
#endif
in vec3 vP;
in vec3 vN;
in vec2 vLm;
out vec4 oColor;
#ifdef RICH
/** Rings of rain drops, one drop per cell and period. */
vec2 drops(vec2 p, float t) {
  vec2 o = vec2(0.);
  for (int k = 0; k < 2; k++) {
    vec2 q = p * (k == 0 ? 5. : 7.3) + float(k) * 17.;
    vec2 c = floor(q);
    float h = fract(sin(dot(c, vec2(12.9898, 78.233))) * 43758.5453);
    float g = fract(h * 91.7);
    float a = fract(t * 1.6 + h);
    vec2 d = q - c - vec2(.3 + .4 * h, .3 + .4 * g);
    float r = length(d);
    float w = sin((r - a * .5) * 46.) * smoothstep(.09, 0., abs(r - a * .5)) * (1. - a);
    o += d / max(r, 1e-3) * w;
  }
  return o;
}
#endif
void main() {
  // A triangle that ends exactly in the plane of the eye can give broken positions, and one such pixel would spoil all reflections.
  if (isnan(vP.x + vP.y + vP.z)) discard;
  vec2 q = vP.xz, dx = dFdx(q), dy = dFdy(q);
  vec3 s0 = texture(uSplat, (q + CORE_HALF) / (2. * CORE_HALF)).rgb;
  vec3 m = texture(uMask, vLm).rgb;
  vec4 big = texture(uNoise, q * .031);
  vec4 fine = texture(uNoise, q * .47);
  float dn = fine.g - .5;
  Lay a = lay(L_DIRT, q, dx, dy);
  float ws = s0.g + dn * .5;
  if (ws > .25) over(a, lay(L_SAND, q, dx, dy), ws);
  float wd = s0.b * .92 + dn * .45;
  if (wd > .25) over(a, lay(big.b > .5 ? L_DEBRIS : L_GRAVEL, q, dx, dy), wd);
  float wa = s0.r + dn * .5;
  if (wa > .25) {
    Lay h = lay(L_ASPHALT, q, dx, dy);
    // Fine sand lies on the asphalt in drifts.
    float dust = smoothstep(.34, .72, big.g * .62 + fine.r * .38) * .58 + .27;
    h.c = mix(h.c, vec3(.4, .33, .235) * (.75 + .25 * h.h), dust * (1. - .55 * smoothstep(.8, 1.3, h.h)));
    over(a, h, wa);
  }
  // Blown sand on top of everything: it fills the hollows of the surface first and thins out to single grains.
  vec3 dr = driftAt(q);
  vec2 slope = vec2(0.);
  float grains = 0.;
  if (dr.r > .04) {
    vec4 tiny = texture(uNoise, q * 1.73);
    float k = dr.r + (fine.r - .5) * .42 + (big.g - .5) * .3 + (tiny.g - .5) * .16 - (a.h - 1.) * .3;
    float cover = smoothstep(.36, .74, k);
    Lay s = lay(L_SAND, q, dx, dy);
    s.c = mix(s.c, DUST * (.8 + .2 * s.h), .3);
    grains = smoothstep(.12, .5, k) * .5;
    a.c = mix(mix(a.c, DUST * (.78 + .3 * tiny.r), grains), s.c, cover);
    a.n = mix(a.n, mix(vec3(.5, .5, s.n.z), s.n, .7), cover);
    a.h = mix(a.h, s.h, cover);
    slope = (.5 - dr.gb) * -2.2 * cover;
    grains = max(grains, cover);
  }
  vec3 G = normalize(vN);
  vec3 d0 = texture(uL0, vLm).rgb, d1 = texture(uL1, vLm).rgb;
  d0 *= d0;
  d1 *= d1;
  Baked b = Baked(d0.r * MAX_SKY, dot(vec4(d0.gb, d1.rg), uKey) * MAX_SUN, d1.b * MAX_LAMP);
  vec3 c = a.c * mix(vec3(.82, .81, .79), vec3(1.14), big.r);
  c *= 1. - .8 * m.r * (1. - .7 * grains);
  c = mix(c, vec3(.44, .37, .275), m.g * .5);
  // The village floor turns into open country before the baked map ends.
  float edge = smoothstep(CORE_HALF - 19., CORE_HALF - 3., max(abs(q.x), abs(q.y)) + (big.g - .5) * 11.);
  vec2 nn = (a.n.xy * 2. - 1.) * 1.2 + slope;
  vec3 N1 = normalize(vec3(G.x + nn.x, G.y, G.z + nn.y));
  float rough = a.n.z;
  if (edge > 0.) {
    vec3 c2, N2;
    float r2, ao2;
    openGround(q, G, dx, dy, c2, N2, r2, ao2);
    c = mix(c, c2, edge);
    N1 = normalize(mix(N1, N2, edge));
    rough = mix(rough, r2, edge);
    float near = smoothstep(CORE_HALF - 7., CORE_HALF - .5, max(abs(q.x), abs(q.y)));
    vec3 o = openLight(G) * ao2;
    b = Baked(mix(b.sky, o.x, near), mix(b.bounce, o.y, near), b.lamp * (1. - near));
  }
  float wet = uAir.x * smoothstep(.2, .6, b.sky);
  float level = mix(.93, .4, uAir.x);
  float depth = m.b * (1. - edge) + (fine.g - .5) * .11 + (1. - a.h) * .05;
  float water = smoothstep(level, level + .045, depth);
  float damp = max(wet, smoothstep(level - .42, level - .02, depth) * smoothstep(.2, .5, m.b));
  c *= 1. - .42 * damp;
  Surf s;
  s.G = G;
  s.N = normalize(mix(N1, G, .4 * damp));
  s.albedo = c;
  s.rough = clamp(mix(rough, .3, damp * .7), .08, 1.);
  s.metal = 0.;
  s.ao = 1.;
  vec3 col = shade(s, vP, b);
  if (water > 0.) {
    vec2 w2 = (texture(uNoise, q * .35 + uAir.w * .012).rg - texture(uNoise, q * .29 - uAir.w * .009).gr) * .035;
#ifdef RICH
    if (uAir.y > 0.) w2 += drops(q, uAir.w) * .16 * uAir.y;
#endif
    vec3 N = normalize(vec3(w2.x, 1., w2.y));
    vec3 V = normalize(cameraPosition - vP);
    float nv = max(dot(N, V), .02);
    float F = .02 + .98 * pow(max(1. - nv, 0.), 5.);
    vec3 R = reflect(-V, N);
    R.y = abs(R.y);
    vec3 refl = envSample(R, .002);
#ifdef MIRROR
    refl = texture(uMirror, gl_FragCoord.xy * uMirrorRes + N.xz * vec2(.35, .5)).rgb;
#endif
    vec3 body = mix(c * .55, vec3(.05, .043, .033), .55) * (ambient(b, N, N) + uSunCol * max(uSunDir.y, 0.) * .5 * sunShadow(vP, s.G));
    vec3 glint = uSunCol * specLight(N, V, uSunDir, .0009, vec3(.02)) * sunShadow(vP, s.G);
    vec3 wcol = mix(body, refl, F) + min(glint, vec3(60.)) + pointLights(Surf(body, N, N, .06, 0., 1.), vP, V, vec3(.02), body);
    col = mix(col, wcol, water);
  }
  oColor = vec4(fog(safe(col), vP), 1.);
}`,
      { uC: u.color, uR: u.relief, uSize: u.size, uMean: u.mean, uL0: u.light0, uL1: u.light1, uMask: u.mask, uSplat: u.splat, uDrift: u.drift, uMirror: mirror, uMirrorRes: { value: new THREE.Vector2(1, 1) } },
      { defines: defs },
    );
  }

  /** Open country around the village, drawn as many instances of one grid. Heights come from an array texture. */
  dunes(u: LevelTextures, heights: THREE.IUniform, layer: (id: string) => number): THREE.ShaderMaterial {
    return this.lit(
      `${TILE_VERTEX}
out vec3 vP;
out vec3 vN;
void main() {
  vP = tileAt(vN);
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.);
}`,
      /* glsl */ `
${GROUND_LAYERS}
in vec3 vP;
in vec3 vN;
out vec4 oColor;
void main() {
  // A triangle that ends exactly in the plane of the eye can give broken positions, and one such pixel would spoil all reflections.
  if (isnan(vP.x + vP.y + vP.z)) discard;
  vec2 q = vP.xz, dx = dFdx(q), dy = dFdy(q);
  vec3 G = normalize(vN);
  Surf s;
  float ao;
  openGround(q, G, dx, dy, s.albedo, s.N, s.rough, ao);
  float wet = uAir.x * .85;
  s.albedo *= 1. - .42 * wet;
  s.rough = clamp(mix(s.rough, .34, wet * .7), .08, 1.);
  s.G = G;
  s.metal = 0.;
  s.ao = 1.;
  vec3 l = openLight(G) * ao;
  oColor = vec4(fog(safe(shade(s, vP, Baked(l.x, l.y, 0.))), vP), 1.);
}`,
      { uC: u.color, uR: u.relief, uSize: u.size, uMean: u.mean, uHeights: heights },
      { defines: groundDefines(layer), side: THREE.DoubleSide },
    );
  }
  duneDepth(heights: THREE.IUniform): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, uniforms: { uHeights: heights }, side: THREE.DoubleSide, colorWrite: false, polygonOffset: true, polygonOffsetFactor: 2.2, polygonOffsetUnits: 4,
      vertexShader: `precision highp sampler2DArray; ${TILE_VERTEX} void main() { vec3 n; gl_Position = projectionMatrix * viewMatrix * vec4(tileAt(n), 1.); }`,
      fragmentShader: 'void main() {}',
    });
  }

  /** Cars, furniture and other things with a texture tile of their own. */
  prop(color: THREE.IUniform, relief: THREE.IUniform, mode: LightMode = 'BAKED', own: Record<string, THREE.IUniform> = {}): THREE.ShaderMaterial {
    return this.lit(
      PROP_VERTEX,
      /* glsl */ `
uniform sampler2D uTile;
uniform sampler2D uTileN;
in vec3 vP;
in vec3 vN;
in vec2 vUv;
in vec3 vTint;
in vec4 vLight;
out vec4 oColor;
void main() {
  vec3 G = normalize(vN);
  if (!gl_FrontFacing) G = -G;
  vec3 c = texture(uTile, vUv).rgb * vTint;
  vec3 n = texture(uTileN, vUv).xyz;
  Baked b = Baked(vLight.x, vLight.y, vLight.z);
  float wet = uAir.x * smoothstep(.22, .6, b.sky) * (.4 + .6 * max(G.y, 0.));
  c *= 1. - .3 * wet;
  Surf s;
  s.G = G;
  s.N = bumped(frameOf(G, vP, vUv), n.xy, 1.);
  s.albedo = c;
  s.rough = clamp(mix(n.z, .16, wet * .7), .05, 1.);
  s.metal = 0.;
  s.ao = vLight.w;
  oColor = vec4(fog(safe(shade(s, vP, b)), vP), 1.);
}`,
      { uTile: color, uTileN: relief, ...own },
      { defines: modeDef(mode) },
    );
  }

  /**
   * Weapons, equipment and arms with a texture set of their own: colour, relief with roughness, and metal, occlusion, cloth.
   * view: in front of the eye, with its own projection and squeezed into the first part of the depth range. bones: skinned with that many bones.
   * cabin: inside of a vehicle that has a shadow map of its own. cloth: millimetres of cloth across the picture, otherwise that of the arms.
   */
  gear(t: GearTextures, o: { view?: ViewUniforms; cabin?: CabinUniforms; bones?: number; mode?: LightMode; cloth?: number }, own: Record<string, THREE.IUniform> = {}): THREE.ShaderMaterial {
    const defines: Record<string, string> = { ...modeDef(o.mode ?? 'PROBE') };
    if (o.cabin) {
      defines.CABIN = defines.OWN_SHADOW = '1';
      // Light of the sun that the windscreen lets through.
      defines.SUN_SHARE = '.80';
    }
    if (o.view) defines.VIEW = '1';
    if (o.view?.uOwnS.value) defines.OWN_SHADOW = '1';
    if (o.bones) defines.BONES = String(o.bones);
    if (o.cloth) defines.CLOTH_MM = o.cloth.toFixed(1);
    return this.lit(
      GEAR_VERTEX,
      /* glsl */ `
uniform sampler2D uC;
uniform sampler2D uR;
uniform sampler2D uM;
#ifdef BONES
uniform sampler2D uWeave;
#endif
#ifdef VIEW
uniform vec4 uCut;       // middle of the eyepiece in clip space, half height, aspect
uniform vec2 uRes;       // 1 / size of the picture in pixels
#endif
in vec3 vP;
in vec3 vN;
in vec2 vUv;
in vec4 vLight;
out vec4 oColor;
void main() {
#ifdef VIEW
  if (uCut.z > 0.) {
    // Inside of a magnifying scope only the enlarged picture is seen.
    vec2 q = (gl_FragCoord.xy * uRes * 2. - 1. - uCut.xy) * vec2(uCut.w, 1.);
    if (dot(q, q) < uCut.z * uCut.z) discard;
  }
#endif
  vec3 G = normalize(vN);
  vec3 c = texture(uC, vUv).rgb;
  vec3 n = texture(uR, vUv).xyz;
  vec3 m = texture(uM, vUv).rgb;
  // Green follows the upward direction of the picture.
  n.y = 1. - n.y;
#ifdef BONES
#ifdef CLOTH_MM
  vec2 mm = vUv * CLOTH_MM;
#else
  // Threads. The glove and the sleeve lie in the picture at different scales.
  vec2 mm = vUv * (vUv.y < .64 ? vec2(347.) : vec2(500., 890.));
#endif
  vec3 th = texture(uWeave, mm / 11.).xyz;
  n.xy += (th.xy - .5) * .62 * m.b;
  c *= 1. + (th.z - .5) * .5 * m.b;
#endif
  Baked b = Baked(vLight.x, vLight.y, vLight.z);
  Surf s;
  s.G = G;
  s.N = bumped(frameOf(G, vP, vUv), n.xy, 1.);
  float wet = uAir.x * smoothstep(.22, .6, b.sky) * (.4 + .6 * max(G.y, 0.));
  s.albedo = c * (1. - .3 * wet * (1. - m.r));
  s.rough = clamp(mix(n.z, .22, wet * .6), .05, 1.);
  s.metal = m.r;
  s.ao = m.g;
  vec3 col = shade(s, vP, b);
#ifdef BONES
  // Fine hairs of the cloth catch light at grazing angles.
  float rim = pow(1. - clamp(dot(s.N, normalize(cameraPosition - vP)), 0., 1.), 4.);
  col += c * m.b * rim * .55 * ambient(b, s.N, G) * m.g;
#endif
#ifndef VIEW
  col = fog(col, vP);
#endif
  oColor = vec4(safe(col), 1.);
}`,
      { uC: t.color, uR: t.relief, uM: t.mask, ...(o.view ?? o.cabin ?? {}), ...own },
      { defines },
    );
  }
  /** The same shapes for shadow maps. */
  gearDepth(bones = 0, own: Record<string, THREE.IUniform> = {}): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, uniforms: own, side: THREE.DoubleSide, colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1.4, polygonOffsetUnits: 2, defines: bones ? { BONES: String(bones) } : {},
      vertexShader: `${INST} ${SKIN} void main() { vec3 p = position, n = normal; bend(p, n); gl_Position = projectionMatrix * viewMatrix * INST * vec4(p, 1.); }`,
      fragmentShader: 'void main() {}',
    });
  }

  /** Leaves: cut out cards that let some sun through and move in the wind. */
  leaves(card: THREE.IUniform, mode: LightMode = 'BAKED'): THREE.ShaderMaterial {
    return this.lit(
      PROP_VERTEX,
      /* glsl */ `
uniform sampler2D uTile;
in vec3 vP;
in vec3 vN;
in vec2 vUv;
in vec3 vTint;
in vec4 vLight;
out vec4 oColor;
void main() {
  vec4 t = texture(uTile, vUv);
  float a = (t.a - .42) / max(fwidth(t.a), .02) + .5;
  if (a < .08) discard;
  vec3 G = normalize(vN);
  vec3 c = t.rgb * vTint;
  Baked b = Baked(vLight.x, vLight.y, vLight.z);
  vec3 V = normalize(cameraPosition - vP);
  float nl = dot(G, uSunDir);
  float sh = sunShadow(vP, nl > 0. ? G : -G);
  vec3 col = c * ambient(b, G, G);
  col += c * uSunCol * sh * (max(nl, 0.) * .75 + .12);
  col += c * vec3(1.05, 1.15, .45) * uSunCol * sh * max(-nl, 0.) * .5;
  col += pointLights(Surf(c, G, G, .7, 0., 1.), vP, V, vec3(.03), c);
  oColor = vec4(fog(safe(col), vP), min(a, 1.));
}`,
      { uTile: card },
      // The alpha only decides which samples are covered. In the picture a leaf is as solid as a wall, see Post.
      { side: THREE.DoubleSide, alphaToCoverage: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.ZeroFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor, defines: { LEAVES: '1', ...modeDef(mode) } },
    );
  }

  /** Depth only version for shadow maps. */
  depth(card?: THREE.IUniform): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: card ? { uTile: card, uAir: this.shared.uAir! } : {},
      side: THREE.DoubleSide,
      colorWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: 1.6,
      polygonOffsetUnits: 3,
      vertexShader: card
        ? `uniform vec4 uAir; out vec2 vUv; ${INST} ${WIND} void main() { vUv = uv; vec4 w = INST * vec4(position, 1.); w.xyz += wind(w.xyz, uv); gl_Position = projectionMatrix * viewMatrix * w; }`
        : `${INST} void main() { gl_Position = projectionMatrix * viewMatrix * INST * vec4(position, 1.); }`,
      fragmentShader: card ? 'uniform sampler2D uTile; in vec2 vUv; void main() { if (texture(uTile, vUv).a < .45) discard; }' : 'void main() {}',
    });
  }
}

const INST = `
#ifdef USE_INSTANCING
#define INST (modelMatrix * instanceMatrix)
#else
#define INST modelMatrix
#endif
`;
const TILE_VERTEX = /* glsl */ `
in vec4 aTile;                       // west edge, north edge, size, layer of the heights
uniform highp sampler2DArray uHeights; // 35 x 35, one cell of border
vec3 tileAt(out vec3 n) {
  ivec2 i = ivec2(position.xy + .5);
  int l = int(aTile.w + .5);
  float e = aTile.z / 32.;
  float h = texelFetch(uHeights, ivec3(i + 1, l), 0).r;
  float x = texelFetch(uHeights, ivec3(i + ivec2(0, 1), l), 0).r - texelFetch(uHeights, ivec3(i + ivec2(2, 1), l), 0).r;
  float z = texelFetch(uHeights, ivec3(i + ivec2(1, 0), l), 0).r - texelFetch(uHeights, ivec3(i + ivec2(1, 2), l), 0).r;
  n = normalize(vec3(x, 2. * e, z));
  return vec3(aTile.x + float(i.x) * e, h - position.z * aTile.z * .05, aTile.y + float(i.y) * e);
}`;
function groundDefines(layer: (id: string) => number): Record<string, string> {
  const d: Record<string, string> = {};
  for (const id of ['asphalt', 'dirt', 'sand', 'gravel', 'debris', 'ripples', 'packed']) d[`L_${id.toUpperCase()}`] = String(layer(id));
  return d;
}

const WIND = /* glsl */ `
vec3 wind(vec3 p, vec2 uv) {
  float g = sin(uAir.w * 1.3 + p.x * .21 + p.z * .17) * .5 + sin(uAir.w * 2.9 + p.x * .9 + p.y) * .22;
  float k = clamp(p.y * .16, 0., 1.) * (.045 + .05 * uAir.y);
  return vec3(g, g * .25, g * .6) * k;
}`;

const SKIN = /* glsl */ `
#ifdef BONES
uniform vec4 uBone[BONES * 3]; // three rows per bone
in vec4 aJoint;
in vec4 aWeight;
void bend(inout vec3 p, inout vec3 n) {
  vec4 a = vec4(0.), b = vec4(0.), c = vec4(0.);
  for (int i = 0; i < 4; i++) {
    int k = int(aJoint[i] + .5) * 3;
    a += uBone[k] * aWeight[i];
    b += uBone[k + 1] * aWeight[i];
    c += uBone[k + 2] * aWeight[i];
  }
  vec4 q = vec4(p, 1.);
  p = vec3(dot(a, q), dot(b, q), dot(c, q));
  n = vec3(dot(a.xyz, n), dot(b.xyz, n), dot(c.xyz, n));
}
#else
void bend(inout vec3 p, inout vec3 n) {}
#endif
`;
const GEAR_VERTEX = /* glsl */ `
#ifdef VIEW
uniform mat4 uVp;
#endif
out vec3 vP;
out vec3 vN;
out vec2 vUv;
out vec4 vLight;
${PART_LIGHT}
${SKIN}
void main() {
  vec3 p = position, n = normal;
  bend(p, n);
  vec4 w = WORLD * vec4(p, 1.);
  vP = w.xyz;
  vN = TURN(n);
  vUv = uv;
  vLight = partLight(vN);
#ifdef VIEW
  gl_Position = uVp * viewMatrix * w;
  // Always in front of the world, in the first twenty-fifth of the depth range.
  gl_Position.z = gl_Position.z * .04 - .96 * gl_Position.w;
#else
  gl_Position = projectionMatrix * viewMatrix * w;
#endif
}`;

const PROP_VERTEX = /* glsl */ `
in vec4 aTint;
out vec3 vP;
out vec3 vN;
out vec2 vUv;
out vec3 vTint;
out vec4 vLight;
${PART_LIGHT}
${WIND}
void main() {
  vec4 w = WORLD * vec4(position, 1.);
#ifdef LEAVES
  w.xyz += wind(w.xyz, uv);
#endif
  vP = w.xyz;
  vN = TURN(normal);
  vUv = uv;
  vTint = aTint.rgb * 2.;
  vLight = partLight(vN);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

export interface GearTextures {
  color: THREE.IUniform;
  relief: THREE.IUniform;
  mask: THREE.IUniform;
}
/** Shadow map of a cabin, see OwnShadow. */
export interface CabinUniforms {
  [k: string]: THREE.IUniform;
  uOwnS: THREE.IUniform;
  uOwnM: THREE.IUniform;
  uOwnP: THREE.IUniform;
}
/** Shared by everything that is held in front of the eye. */
export interface ViewUniforms {
  [k: string]: THREE.IUniform;
  uVp: THREE.IUniform;
  uCut: THREE.IUniform;
  uRes: THREE.IUniform;
  uProbe: THREE.IUniform;
  uOwnS: THREE.IUniform;
  uOwnM: THREE.IUniform;
  uOwnP: THREE.IUniform;
}

export interface LevelTextures {
  color: THREE.IUniform;
  relief: THREE.IUniform;
  size: THREE.IUniform;
  mean: THREE.IUniform;
  light0: THREE.IUniform;
  light1: THREE.IUniform;
  mask: THREE.IUniform;
  splat: THREE.IUniform;
  drift: THREE.IUniform;
}

/** Threads of cloth: 16 x 16 crossing threads per tile, slope in x and y, brightness in z. */
export function weaveTexture(): THREE.DataTexture {
  const N = 256;
  const T = 16;
  const h = new Float32Array(N * N);
  const px = N / T;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = Math.floor(x / px);
      const j = Math.floor(y / px);
      const u = (x + 0.5) / px - i - 0.5;
      const v = (y + 0.5) / px - j - 0.5;
      // Twill: every thread runs over two others and under two, shifted by one per row.
      const over = (i + j) % 4 < 2;
      const [a, b] = over ? [u, v] : [v, u];
      const round = Math.sqrt(Math.max(0, 1 - (a / 0.52) ** 2));
      const twist = 0.1 * Math.sin((b * 3 + a * 2.4 + i * 1.7 + j * 2.3) * 6.2832);
      h[y * N + x] = round * (0.8 + twist) - 0.25 * b * b;
    }
  }
  const d = new Uint8Array(N * N * 4);
  const at = (x: number, y: number): number => h[((y + N) % N) * N + ((x + N) % N)]!;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 4;
      d[i] = 127.5 - Math.max(-1, Math.min(1, (at(x + 1, y) - at(x - 1, y)) * 1.4)) * 127;
      d[i + 1] = 127.5 - Math.max(-1, Math.min(1, (at(x, y + 1) - at(x, y - 1)) * 1.4)) * 127;
      d[i + 2] = Math.max(0, Math.min(255, 40 + at(x, y) * 190));
      d[i + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(d, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** Tileable value noise: four channels with different patterns, 256 x 256. */
export function noiseTexture(): THREE.DataTexture {
  const N = 256;
  const d = new Uint8Array(N * N * 4);
  let seed = 12345;
  const rnd = (): number => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) / 16777216;
  for (let c = 0; c < 4; c++) {
    const acc = new Float32Array(N * N);
    for (let o = 0, cells = c === 1 ? 8 : 4, amp = 1; o < 6; o++, cells *= 2, amp *= 0.58) {
      const g = Float32Array.from({ length: cells * cells }, rnd);
      const s = cells / N;
      for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++) {
          const fx = x * s, fy = y * s;
          const ix = Math.floor(fx), iy = Math.floor(fy);
          let tx = fx - ix, ty = fy - iy;
          tx = tx * tx * (3 - 2 * tx);
          ty = ty * ty * (3 - 2 * ty);
          const at = (a: number, b: number): number => g[((iy + b) % cells) * cells + ((ix + a) % cells)]!;
          acc[y * N + x]! += amp * ((at(0, 0) * (1 - tx) + at(1, 0) * tx) * (1 - ty) + (at(0, 1) * (1 - tx) + at(1, 1) * tx) * ty);
        }
    }
    let mean = 0, dev = 0;
    for (const v of acc) mean += v;
    mean /= N * N;
    for (const v of acc) dev += (v - mean) ** 2;
    dev = Math.sqrt(dev / (N * N));
    for (let i = 0; i < N * N; i++) d[i * 4 + c] = Math.min(255, Math.max(0, 127.5 + ((acc[i]! - mean) / dev) * 48));
  }
  const t = new THREE.DataTexture(d, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}
