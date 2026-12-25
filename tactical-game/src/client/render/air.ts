import * as THREE from 'three';
import type { Loader } from './assets.ts';
import { texture } from './assets.ts';
import type { Materials } from './materials.ts';

type V3 = readonly [number, number, number];
/** One soft puff of smoke, dust, steam or fire, or the whole of a burst that stands on the ground. */
export interface Puff {
  x: number;
  y: number;
  z: number;
  vx?: number;
  vy?: number;
  vz?: number;
  /** Radius at the start and at the end in metres. */
  r0: number;
  r1: number;
  life: number;
  /** Share of its light that it throws back, and how much it hides at its thickest. */
  color: V3;
  a: number;
  /** A burst runs through its own pictures and stays upright, everything else is a rolling ball of smoke. */
  burst?: boolean;
  /** A tongue of fire that stands on its place. */
  flame?: boolean;
  /** Seconds until it is fully there. */
  fadeIn?: number;
  /** Slowing down per second, speed upwards it drifts to, and share of the wind that carries it. */
  drag?: number;
  rise?: number;
  wind?: number;
  /** Glow at the start, 1 = the hottest part of a fireball. */
  heat?: number;
  /** Seconds until the glow is gone. */
  cool?: number;
  spin?: number;
  /** Seconds to wait before it appears. */
  delay?: number;
  /** How far it is eaten away from its thin parts at the end, 0-1. */
  worn?: number;
  /** Ambient light where it is: sky, bounced sun, lamps. */
  light: V3;
}
interface Live extends Required<Omit<Puff, 'light' | 'color' | 'burst' | 'flame'>> {
  t: number;
  rot: number;
  seed: number;
  color: V3;
  light: V3;
  key: number;
  /** First picture on the sheet, -1 = burst, -2 = flame, and whether it is mirrored. */
  first: number;
  flip: number;
}
/** A glowing splinter: where it is, where it is going, and how far its way is free. */
export interface Spark {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  /** Brightness and width in metres. */
  glow: number;
  wide: number;
  /** Metres until it meets something, and height of the ground there. */
  free: number;
  floor: number;
  delay?: number;
  /** A small red lamp that stays where it is. */
  lamp?: boolean;
}
/** Smoke that fills a ball of the rules: whoever looks through its middle sees nothing. */
export interface Ball {
  x: number;
  y: number;
  z: number;
  r: number;
  /** Share of the light that one metre in its middle takes away. */
  thick: number;
  color: V3;
  light: V3;
}

/** The sheet has 8 x 8 pictures: 40 of a burst, then three balls of smoke with 8 each. See tools/blast.py. */
const SIDE = 8;
const BURST = 40;
const PUFFS = 3;
/** Seconds of the burst from its first to its last picture. They follow each other fast at first, then slower and slower. */
export const BURST_SEC = 1.75;
const burstAt = (k: number): number => (BURST - 1) * k ** (1 / 2.1);
export const BALLS = 4;

const SHEET = /* glsl */ `
uniform sampler2D uSmA;   // light from the right, left, above
uniform sampler2D uSmB;   // light from below, the front, behind
uniform sampler2D uSmC;   // how much it hides, how hot it is
`;

const VERTEX = /* glsl */ `
in vec4 aPos;    // middle, radius
in vec4 aCol;    // colour, how much it hides
in vec4 aMisc;   // turn, seed, glow, eaten away
in vec4 aTile;   // picture, next picture, share of the next, 1 = mirrored + 2 = stands upright + 4 = flame
in vec3 aLit;
out vec4 vUv;
out vec3 vQ;     // place in the picture, 1 = flame
out vec4 vCol;
out vec4 vMisc;
out vec3 vPt;    // light of the fires around it, and where it comes from in the axes of the picture
out vec3 vPd;
out vec3 vTop;
out vec3 vSide;
out vec3 vLow;
out vec3 vSun;
out vec3 vL;     // sun in the axes of the picture
out vec3 vUp;    // upwards in the axes of the picture
out vec3 vP;
out vec3 vZ;     // distance ahead, softness of its contact with the world, share of the next picture
float lit1(sampler2DShadow s, vec3 p) { return texture(s, vec3(p.xy, p.z - .0006)); }
vec2 cell(float f, vec2 q) { float r = floor(f / ${SIDE}. + .001); return (vec2(f - r * ${SIDE}., r) + q) / ${SIDE}.; }
void main() {
  vec3 X = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 Y = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 Z = normalize(cameraPosition - aPos.xyz + vec3(0., 1e-4, 0.));
  vec3 A, B;
  if (aTile.w > 1.5) {
    // Stands on the ground as long as it is not seen from high above.
    B = normalize(mix(vec3(0., 1., 0.), Y, smoothstep(.6, .95, abs(Z.y))));
    A = normalize(cross(B, Z));
    Z = cross(A, B);
  } else {
    X = normalize(X - Z * dot(X, Z));
    Y = cross(Z, X);
    float c = cos(aMisc.x), s = sin(aMisc.x);
    A = X * c + Y * s;
    B = Y * c - X * s;
  }
  if (mod(aTile.w, 2.) > .5) A = -A;
  vQ = vec3(position.xy, step(3.5, aTile.w));
  if (vQ.z > .5) A *= .6;
  vec2 q = mix(vec2(.004), vec2(.996), vec2(position.x * .5 + .5, .5 - position.y * .5));
  vUv = vec4(cell(aTile.x, q), cell(aTile.y, q));
  vP = aPos.xyz + (A * position.x + B * (position.y + vQ.z)) * aPos.w;
  vCol = aCol;
  vMisc = aMisc;
  vec4 v = viewMatrix * vec4(vP, 1.);
  vZ = vec3(-v.z, clamp(aPos.w * .45, .2, 1.3), aTile.z);
  gl_Position = projectionMatrix * v;
  vTop = uSkyZen * aLit.x * .55 + uLampCol * aLit.z * .4;
  vSide = mix(uSkyHor, uSkyZen, .3) * aLit.x * .45 + uBounceCol * aLit.y * .4 + uLampCol * aLit.z * .5;
  vLow = uBounceCol * aLit.y * .7 + uLampCol * aLit.z * .3;
  // Shadow at the middle is enough for something soft.
  float sh = 1.;
  vec3 at = aPos.xyz + uSunDir * aPos.w * .5;
#if SHADOW_MAPS > 0
  vec3 p0 = (uShM0 * vec4(at, 1.)).xyz;
  vec3 d0 = abs(p0 - .5);
  if (max(d0.x, max(d0.y, d0.z)) < .48) sh = lit1(uSh0, p0);
  else
#endif
  {
    vec3 p2 = (uShM2 * vec4(at, 1.)).xyz;
    vec3 d2 = abs(p2 - .5);
    if (max(d2.x, max(d2.y, d2.z)) < .498) sh = lit1(uSh2, p2);
  }
  vSun = uSunCol * sh;
  vPt = vec3(0.);
  vec3 to = vec3(0.);
  for (int i = 0; i < NPL; i++) {
    float r = uPL[i].w;
    vec3 L = uPL[i].xyz - aPos.xyz;
    float d = dot(L, L);
    if (r > 0. && d < r * r) {
      vec3 e = uPC[i] * (1. - d / (r * r)) / (d + .5 + aPos.w * aPos.w);
      vPt += e * .45;
      to += L * (e.r / sqrt(d + .01));
    }
  }
  to /= max(length(to), 1e-4);
  vPd = vec3(dot(to, A), dot(to, B), dot(to, Z));
  if (uHL.x > 0.) {
    // In the beams of a vehicle.
    vec3 h = (uHM * vec4(aPos.xyz, 1.)).xyz;
    vec2 f = beams(h, .06);
    if (f.x + f.y > 0.) vSide += HEAD_COL * (f.x + f.y) * headFree(aPos.xyz) * uHL.x / (dot(h, h) + 24.) * .5;
  }
  vL = vec3(dot(uSunDir, A), dot(uSunDir, B), dot(uSunDir, Z));
  vUp = vec3(A.y, B.y, Z.y);
}`;

const FRAGMENT = /* glsl */ `
uniform sampler2D uDepth;
uniform sampler2D uNoise;
uniform vec4 uClip;      // -, -, near, far
${SHEET}
in vec4 vUv;
in vec3 vQ;
in vec4 vCol;
in vec4 vMisc;
in vec3 vPt;
in vec3 vPd;
in vec3 vTop;
in vec3 vSide;
in vec3 vLow;
in vec3 vSun;
in vec3 vL;
in vec3 vUp;
in vec3 vP;
in vec3 vZ;
out vec4 o;
vec3 pa, pb;
/** Light that the smoke throws to the eye when it comes from one direction: the smoke in the picture shadows itself. */
float from(vec3 d) {
  vec3 w = d * d;
  return w.x * (d.x > 0. ? pa.x : pa.y) + w.y * (d.y > 0. ? pa.z : pb.x) + w.z * (d.z > 0. ? pb.y : pb.z);
}
void main() {
  vec2 m = mix(texture(uSmC, vUv.xy).rg, texture(uSmC, vUv.zw).rg, vZ.z);
  vec2 id = vMisc.y * vec2(7.3, 3.1);
  float n = texture(uNoise, vQ.xy * .33 + id).r;
  // Eaten away from its thin parts as it grows old.
  float gone = vMisc.w * (.7 + .6 * n);
  float a = clamp((m.r - gone) / max(1. - gone, .05), 0., 1.) * vCol.a;
  // Soft where it meets walls and the ground. The weapon in front of the eye does not count.
  float d = texelFetch(uDepth, ivec2(gl_FragCoord.xy) * 2, 0).r, near = 1.;
  if (d > .0405 && d < 1.) near = clamp((uClip.z * uClip.w / (uClip.w - d * (uClip.w - uClip.z)) - vZ.x) / vZ.y + .3, 0., 1.);
  near *= smoothstep(.1, 1.1, vZ.x);
  if (vQ.z > .5) {
    // Tongues of fire: noise that runs upwards and tears them off at the top.
    float y = vQ.y * .5 + .5;
    float big = texture(uNoise, vec2(vQ.x * .2, y * .24 - uAir.w * .5) + id).r - .5, small = texture(uNoise, vec2(vQ.x * .3, y * .3 - uAir.w * .85) + id.yx).g - .5;
    float x = abs(vQ.x + (big * 1.7 + small * .6) * y) / (.86 * sqrt(max(1. - y * .92, 0.)));
    m = vec2(clamp((1. - x) * 1.9, 0., 1.) * smoothstep(0., .14, y) * (1. - smoothstep(.42, .96, y + big * .9 + small * .5)));
    a = m.r * m.r * .3 * vCol.a;
  }
  a *= near;
  float h = vMisc.z * m.g * near;
  if (a < .003 && h < .01) discard;
  pa = mix(texture(uSmA, vUv.xy).rgb, texture(uSmA, vUv.zw).rgb, vZ.z);
  pb = mix(texture(uSmB, vUv.xy).rgb, texture(uSmB, vUv.zw).rgb, vZ.z);
  // Against the sun the thin parts shine.
  float mu = max(dot(normalize(vP - cameraPosition), uSunDir), 0.);
  mu *= mu;
  vec3 c = vTop * from(vUp) + vLow * from(-vUp) + vSide * (pa.x + pa.y + pb.y + pb.z) * .25 + vSun * from(vL) * (.82 + 1.5 * mu * mu * mu * (1. - m.r)) + vPt * from(vPd);
  c *= vCol.rgb;
  vec4 f = airAt(vP);
  c = mix(c, f.rgb, f.a);
  // Fire: white in the thick middle, orange, then red at the rim.
  vec3 glow = vec3(1., .25, .032) * h * h * 15. + vec3(1., .7, .33) * h * h * h * h * 44.;
  o = vec4(min(c * a + glow, vec3(60.)), 1. - a);
}`;

const BALL_FRAGMENT = /* glsl */ `
uniform sampler2D uDepth;
uniform sampler2D uNoise;
uniform vec4 uClip;
uniform vec4 uBall[${BALLS}];
uniform vec4 uBallC[${BALLS}];     // colour, share taken away per metre
uniform vec3 uBallL[${BALLS}];     // sky, bounced sun, lamps
in vec3 vD;
flat in float vPix;                // width of a pixel one metre ahead
out vec4 o;
// Small steps in a large one.
#if SHADOW_TAPS > 12
#define FINE 4
#elif SHADOW_TAPS > 4
#define FINE 3
#else
#define FINE 2
#endif
/** Noise in space out of the flat picture: slanted layers that lie above one another, each one from another place of it. Only its large shapes,
    because small ones would be drawn out from one layer to the next. */
vec2 solid(vec3 p, float lod) {
  p = mat3(.79, .37, -.49, -.52, .82, -.23, .31, .44, .84) * p;
  lod = max(lod, 3.);
  float z = p.y * 6.5, i = floor(z), f = z - i;
  f = f * f * (3. - 2. * f);
  vec2 a = p.xz + i * vec2(.37, .173);
  return mix(textureLod(uNoise, a, lod).rg, textureLod(uNoise, a + vec2(.37, .173), lod).rg, f);
}
/** How thick it is at a place, which is given in radii from the middle. y: 0 in the creases between two billows, 1 on top of them. z: way to its surface. */
vec3 body(vec3 q, vec3 drift, float lod, bool fine) {
  float s = length(q);
  if (s > 1.4) return vec3(0., 1., s - 1.3);
  vec2 n = abs(solid(q * .46 + drift, lod) * 2. - 1.);
  float lump = n.x * .62 + n.y * .2;
  float edge = .8 + lump;
  if (fine && abs(edge - s) < .3) edge += (solid(q.zxy * 1.9 + drift * 2.3, lod + 2.).x - .5) * .3;
  return vec3(clamp((edge - s) * 9., 0., 1.), clamp(lump * 2.2, 0., 1.), s - edge);
}
void main() {
  float d = texelFetch(uDepth, ivec2(gl_FragCoord.xy) * 2, 0).r;
  float l = length(vD);
  vec3 v = vD / l;
  float far = d > .0405 ? l * uClip.z * uClip.w / (uClip.w - d * (uClip.w - uClip.z)) : 1e4;
  float jit = ign(gl_FragCoord.xy), mu = max(dot(v, uSunDir), 0.);
  mu *= mu * mu;
  vec4 sum = vec4(0., 0., 0., 1.);
  for (int i = 0; i < ${BALLS}; i++) {
    float r = uBall[i].w;
    if (r <= .05) continue;
    // In radii. The rules make it a little lower than wide.
    vec3 flat3 = vec3(1., 1.25, 1.) / r;
    vec3 p = (cameraPosition - uBall[i].xyz) * flat3, w = v * flat3;
    float A = dot(w, w), b = dot(p, w), c = dot(p, p), q = b * b - A * (c - 1.6);
    if (q <= 0.) continue;
    q = sqrt(q);
    float t0 = max((-b - q) / A, 0.), t1 = min((-b + q) / A, far);
    if (t1 <= t0) continue;
    float lod = log2(max(1., vPix * (t0 + r * .3) / r * .46 * 256.));
    vec3 drift = fract(uBall[i].xyz * vec3(.137, 0., .173)) + vec3(uAir.w * .006, -uAir.w * .011, uAir.w * .004);
    // Large steps to its surface, small ones into it. The way to the surface sets their length, so that no billow is jumped over.
    float h = r * .15 / float(FINE), t = t0;
    for (int k = 0; k < 20 && t < t1; k++) {
      float e = body(p + w * t, drift, lod, false).z;
      if (e < .03) {
        t += r * max(e, 0.) * .8;
        break;
      }
      t += r * clamp(e * .75, .03, .3);
    }
    if (t >= t1) continue;
    t += h * (jit - .5) * .3 * step(t0 + .001, t);
    // The sun where the eye meets it. Buildings throw their shadow on it.
    vec3 at = cameraPosition + v * min(t + r * .1, t1), S = normalize(uSunDir * flat3);
    float sh = sunShadow(at, uSunDir);
    vec3 L = uBallL[i], top = mix(uSkyHor, uSkyZen, .6) * L.x * .95 + uLampCol * L.z * .5, low = uBounceCol * L.y * .75 + mix(uSkyHor, uSkyZen, .2) * L.x * .3 + uLampCol * L.z * .5, near = vec3(0.);
    for (int k = 0; k < NPL; k++) {
      vec3 e = uPL[k].xyz - at;
      float g = dot(e, e), z = uPL[k].w;
      if (z > 0. && g < z * z) near += uPC[k] * (1. - g / (z * z)) / (g + 1.) * .4;
    }
    if (uHL.x > 0.) {
      vec3 e = (uHM * vec4(at, 1.)).xyz;
      vec2 f = beams(e, .06);
      if (f.x + f.y > 0.) near += HEAD_COL * (f.x + f.y) * headFree(at) * uHL.x / (dot(e, e) + 24.) * .5;
    }
    float T = 1., was = body(p + w * t, drift, lod, true).x;
    vec3 light = vec3(0.);
    for (int k = 0; k < FINE * 6; k++) {
      float e = min(t + h, t1);
      vec3 g = p + w * e;
      vec3 m = body(g, drift, lod, true);
      float mid = (m.x + was) * .5;
      was = m.x;
      if (mid > .002) {
        float stop = 1. - exp(-mid * uBallC[i].w * (e - t));
        // Shadow of the smoke on itself: the billow next to it, and the whole of it.
        float own = sh * exp(-2.1 * body(g + S * .17, drift, lod + 1., false).x - 1.9 * clamp((1. - length(g + S * .55)) * 1.6, 0., 1.));
        float up = clamp(.5 + .62 * g.y, 0., 1.);
        light += T * stop * ((mix(low, top, up) + near) * (.42 + .58 * m.y) + uSunCol * (own * (.64 + 1.3 * mu * (1. - m.x)) + sh * .06));
        T *= 1. - stop;
        if (T < .015) break;
      }
      t = e;
      if (t >= t1) break;
    }
    // What is left of its solid middle behind the last step.
    float k = b * b - A * (c - .6);
    if (T > .015 && k > 0.) {
      float rest = min((-b + sqrt(k)) / A, t1) - max(t, (-b - sqrt(k)) / A);
      if (rest > 0.) {
        float stop = 1. - exp(-uBallC[i].w * rest);
        light += T * stop * mix(low, top, .4) * .6;
        T *= 1. - stop;
      }
    }
    float a = 1. - T;
    if (a < .002) continue;
    vec4 f = airAt(at);
    sum.rgb += sum.a * mix(light * uBallC[i].rgb, f.rgb * a, f.a);
    sum.a *= T;
  }
  if (sum.a > .998) discard;
  o = sum;
}`;
const RAY_VERTEX = /* glsl */ `
uniform vec4 uClip;
out vec3 vD;
flat out float vPix;
void main() {
  gl_Position = vec4(position.xy, 0., 1.);
  vPix = 2. / (projectionMatrix[1][1] * uClip.y);
  // Direction of this place in the picture, one metre deep.
  vec3 e = vec3(position.x / projectionMatrix[0][0], position.y / projectionMatrix[1][1], -1.);
  vD = transpose(mat3(viewMatrix)) * e;
}`;

const SPARK_VERTEX = /* glsl */ `
in vec4 aHead;   // place, width in metres
in vec4 aTail;   // place a moment ago, brightness (negative: a red lamp)
uniform vec4 uClip;      // width of a pixel by its height is 1: size of this picture, near, far
out vec2 vQ;
out float vG;
out float vZ;
void main() {
  vec4 a = viewMatrix * vec4(aHead.xyz, 1.), b = viewMatrix * vec4(aTail.xyz, 1.);
  gl_Position = vec4(2., 2., 2., 1.);
  vQ = position.xy;
  vG = 0.;
  vZ = -a.z;
  if (a.z > -.15 || b.z > -.15) return;
  vec4 p = projectionMatrix * a, q = projectionMatrix * b;
  vec2 s = uClip.xy * .5, d = (p.xy / p.w - q.xy / q.w) * s;
  float l = length(d);
  d = l > 1e-4 ? d / l : vec2(1., 0.);
  // Never thinner than the picture can show; it gets darker instead.
  float w = projectionMatrix[1][1] * aHead.w / p.w * s.y, r = max(w, .55);
  vG = aTail.w * min(1., w / r);
  vec4 m = position.x > 0. ? p : q;
  gl_Position = vec4(m.xy + (d * position.x * r + vec2(-d.y, d.x) * position.y * r) / s * m.w, m.zw);
}`;
const SPARK_FRAGMENT = /* glsl */ `
uniform sampler2D uDepth;
uniform vec4 uClip;
in vec2 vQ;
in float vG;
in float vZ;
out vec4 o;
void main() {
  float d = texelFetch(uDepth, ivec2(gl_FragCoord.xy) * 2, 0).r;
  if (d <= .0405 || uClip.z * uClip.w / (uClip.w - d * (uClip.w - uClip.z)) < vZ) discard;
  if (vG < 0.) {
    float k = max(0., 1. - dot(vQ, vQ));
    o = vec4(vec3(1., .035, .02) * k * k * -vG, 1.);
    return;
  }
  // Bright at the head, thin and dim towards the tail.
  float k = smoothstep(-1.05, .75, vQ.x);
  k *= k * clamp(1. - vQ.y * vQ.y / max(k, .15), 0., 1.);
  float h = vG * k;
  o = vec4(min(vec3(1., .3, .05) * h * 5. + vec3(1., .75, .42) * h * h * 7., vec3(60.)), 1.);
}`;

const ROWS = { aPos: 4, aCol: 4, aMisc: 4, aTile: 4, aLit: 3 } as const;
type Row = keyof typeof ROWS;
const quad = (): THREE.InstancedBufferGeometry => {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
};
const row = (g: THREE.InstancedBufferGeometry, name: string, n: number, size: number): THREE.InstancedBufferAttribute => {
  const a = new THREE.InstancedBufferAttribute(new Float32Array(n * size), size);
  a.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute(name, a);
  return a;
};
const send = (a: THREE.InstancedBufferAttribute, n: number): void => {
  a.clearUpdateRanges();
  a.addUpdateRange(0, n * a.itemSize);
  a.needsUpdate = true;
};
/** Seconds of its way that a spark draws at once. */
const TRAIL = 1 / 40;

/** Smoke, dust, fire and sparks. Drawn at half the size after the solid world and laid over it, see Post.drawAir. */
export class Air {
  readonly scene = new THREE.Scene();
  readonly capacity: number;
  readonly balls: Ball[] = [];
  /** The depth of the finished world, and near and far of the camera that drew it. */
  readonly depth: THREE.IUniform = { value: null };
  readonly clip: THREE.IUniform<THREE.Vector4> = { value: new THREE.Vector4(1, 1, 0.1, 1000) };
  private readonly sheet = { uSmA: { value: null as THREE.Texture | null }, uSmB: { value: null as THREE.Texture | null }, uSmC: { value: null as THREE.Texture | null } };
  private readonly live: Live[] = [];
  private readonly sparks: (Spark & { t: number; gone: number })[] = [];
  private readonly mesh: THREE.Mesh;
  private readonly streaks: THREE.Mesh;
  private readonly core: THREE.Mesh;
  private readonly geo = quad();
  private readonly thin = quad();
  private readonly rows: Record<Row, THREE.InstancedBufferAttribute>;
  private readonly head: THREE.InstancedBufferAttribute;
  private readonly tail: THREE.InstancedBufferAttribute;
  private readonly at: THREE.Vector4[] = Array.from({ length: BALLS }, () => new THREE.Vector4());
  private readonly tone: THREE.Vector4[] = Array.from({ length: BALLS }, () => new THREE.Vector4());
  private readonly lit: THREE.Vector3[] = Array.from({ length: BALLS }, () => new THREE.Vector3());
  private first = false;

  constructor(mats: Materials, capacity: number) {
    this.capacity = capacity;
    this.rows = Object.fromEntries(Object.entries(ROWS).map(([k, n]) => [k, row(this.geo, k, capacity, n)])) as Record<Row, THREE.InstancedBufferAttribute>;
    this.head = row(this.thin, 'aHead', capacity, 4);
    this.tail = row(this.thin, 'aTail', capacity, 4);
    const own = { uDepth: this.depth, uClip: this.clip };
    // Colour is laid over what is there, alpha keeps the share of the world that still shows through.
    const over = { transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.SrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.SrcAlphaFactor } as const;
    this.mesh = new THREE.Mesh(this.geo, mats.lit(VERTEX, FRAGMENT, { ...own, ...this.sheet }, over));
    this.streaks = new THREE.Mesh(this.thin, mats.lit(SPARK_VERTEX, SPARK_FRAGMENT, own, { ...over, blendDst: THREE.OneFactor, blendDstAlpha: THREE.OneFactor }));
    const all = new THREE.BufferGeometry();
    all.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.core = new THREE.Mesh(all, mats.lit(RAY_VERTEX, BALL_FRAGMENT, { ...own, uBall: { value: this.at }, uBallC: { value: this.tone }, uBallL: { value: this.lit } }, over));
    [this.core, this.mesh, this.streaks].forEach((m, i) => {
      m.frustumCulled = false;
      m.renderOrder = i;
      this.scene.add(m);
    });
    this.show(0, 0);
  }

  /** The pictures of the smoke. small: half the size. */
  async load(r: THREE.WebGLRenderer, from: Loader, small: boolean): Promise<void> {
    const [a, b, c] = await Promise.all(['a', 'b', 'c'].map((k) => from.image(`smoke_${k}${small ? '_s' : ''}.avif`)));
    [a!, b!, c!].forEach((img, i) => {
      [this.sheet.uSmA, this.sheet.uSmB, this.sheet.uSmC][i]!.value = texture(r, img);
      img.close();
    });
  }

  /** Share of the light from a place that comes through the balls of smoke in between. */
  private through(eye: THREE.Vector3, x: number, y: number, z: number): number {
    let deep = 0;
    for (const b of this.balls) {
      const r = b.r * 0.86;
      if (r <= 0.05) continue;
      const [px, py, pz] = [(eye.x - b.x) / r, ((eye.y - b.y) * 1.25) / r, (eye.z - b.z) / r];
      const [dx, dy, dz] = [(x - eye.x) / r, ((y - eye.y) * 1.25) / r, (z - eye.z) / r];
      const a = dx * dx + dy * dy + dz * dz;
      const h = px * dx + py * dy + pz * dz;
      const q = h * h - a * (px * px + py * py + pz * pz - 1);
      if (q <= 0 || a < 1e-9) continue;
      const s = Math.sqrt(q);
      deep += Math.max(0, Math.min(1, (s - h) / a) - Math.max(0, (-s - h) / a)) * Math.hypot(x - eye.x, y - eye.y, z - eye.z) * b.thick;
    }
    return Math.exp(-deep);
  }

  private show(puffs: number, sparks: number): void {
    this.geo.instanceCount = puffs;
    this.mesh.visible = puffs > 0;
    this.thin.instanceCount = sparks;
    this.streaks.visible = sparks > 0;
    this.core.visible = this.balls.length > 0;
  }
  /** Something of this is in the picture. */
  get seen(): boolean {
    return this.mesh.visible || this.streaks.visible || this.core.visible;
  }
  /** Puffs and sparks that are alive. */
  get alive(): readonly [number, number] {
    return [this.live.length, this.sparks.length];
  }

  add(p: Puff): void {
    if (this.live.length >= this.capacity) {
      // The one closest to its end makes room.
      let k = 0;
      for (let i = 1; i < this.live.length; i++) if (this.live[i]!.t / this.live[i]!.life > this.live[k]!.t / this.live[k]!.life) k = i;
      this.live.splice(k, 1);
    }
    const s = Math.random();
    this.live.push({
      vx: 0, vy: 0, vz: 0, fadeIn: 0.05, drag: 1.5, rise: 0, wind: 1, heat: 0, cool: 0.3, spin: (s - 0.5) * 0.5, delay: 0, worn: 0.55, ...p, t: 0, rot: s * 6.283, seed: Math.random(), key: 0,
      first: p.burst ? -1 : p.flame ? -2 : BURST + Math.floor(Math.random() * PUFFS) * SIDE, flip: Math.random() < 0.5 ? 1 : 0,
    });
  }
  spark(p: Spark): void {
    if (this.sparks.length >= this.capacity) this.sparks.shift();
    this.sparks.push({ ...p, t: -(p.delay ?? 0), gone: 0 });
  }
  clear(): void {
    this.live.length = this.sparks.length = this.balls.length = 0;
    this.show(0, 0);
  }
  /** The next picture draws one of everything without anything being seen, so that the first real one does not have to wait for its program. */
  prime(): void {
    this.first = true;
  }

  update(dt: number, eye: THREE.Vector3, look: THREE.Vector3, wind: readonly [number, number]): void {
    const { live, rows } = this;
    for (let i = live.length - 1; i >= 0; i--) {
      const p = live[i]!;
      if (p.delay > 0) {
        p.delay -= dt;
        p.key = -1e3;
        continue;
      }
      p.t += dt;
      if (p.t >= p.life) {
        live.splice(i, 1);
        continue;
      }
      const k = Math.exp(-p.drag * dt);
      const wx = wind[0] * p.wind;
      const wz = wind[1] * p.wind;
      p.vx = wx + (p.vx - wx) * k;
      p.vy = p.rise + (p.vy - p.rise) * k;
      p.vz = wz + (p.vz - wz) * k;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.rot += p.spin * dt;
      p.key = (p.x - eye.x) * look.x + (p.y - eye.y) * look.y + (p.z - eye.z) * look.z;
    }
    // Far ones first.
    const order = live.filter((p) => p.delay <= 0 && p.key > -p.r1 && p.t > 0).sort((a, b) => b.key - a.key);
    const [P, C, M, T, L] = [rows.aPos.array, rows.aCol.array, rows.aMisc.array, rows.aTile.array, rows.aLit.array];
    order.forEach((p, i) => {
      const k = p.t / p.life;
      const o = i * 4;
      const grow = 1 - (1 - k) ** 2.4;
      const out = k > 0.45 ? 1 - (k - 0.45) / 0.55 : 1;
      const at = p.first === -1 ? burstAt(k) : p.first < 0 ? 0 : k * (SIDE - 1);
      const now = Math.min(Math.floor(at), (p.first < 0 ? BURST : SIDE) - 1);
      P[o] = p.x;
      P[o + 1] = p.y;
      P[o + 2] = p.z;
      P[o + 3] = p.r0 + (p.r1 - p.r0) * grow;
      C[o] = p.color[0];
      C[o + 1] = p.color[1];
      C[o + 2] = p.color[2];
      const seen = this.balls.length ? this.through(eye, p.x, p.y, p.z) : 1;
      C[o + 3] = p.a * Math.min(1, p.t / Math.max(1e-3, p.fadeIn)) * out * (2 - out) * seen;
      M[o] = p.rot;
      M[o + 1] = p.seed;
      M[o + 2] = p.heat * Math.max(0, 1 - p.t / p.cool) * seen ** 0.5;
      M[o + 3] = p.worn * k * k;
      T[o] = Math.max(p.first, 0) + now;
      T[o + 1] = Math.max(p.first, 0) + Math.min(now + 1, (p.first < 0 ? BURST : SIDE) - 1);
      T[o + 2] = at - now;
      T[o + 3] = p.flip + (p.first === -1 ? 2 : p.first < 0 ? 6 : 0);
      L[i * 3] = p.light[0];
      L[i * 3 + 1] = p.light[1];
      L[i * 3 + 2] = p.light[2];
    });
    for (const a of Object.values(rows)) send(a, order.length);
    this.balls.slice(0, BALLS).forEach((b, i) => {
      this.at[i]!.set(b.x, b.y, b.z, b.r);
      this.tone[i]!.set(...b.color, b.thick);
      this.lit[i]!.set(...b.light);
    });
    for (let i = this.balls.length; i < BALLS; i++) this.at[i]!.w = 0;
    this.show(order.length, this.fly(dt, eye));
    if (!this.first) return;
    this.first = false;
    for (const a of [...Object.values(rows), this.head, this.tail]) {
      (a.array as Float32Array).fill(0, 0, a.itemSize);
      send(a, 1);
    }
    this.show(1, 1);
    this.core.visible = true;
  }
  /** Sparks slow down in the air, fall and jump once. Returns how many are in the picture. */
  private fly(dt: number, eye: THREE.Vector3): number {
    const { sparks, head, tail } = this;
    let n = 0;
    for (let i = sparks.length - 1; i >= 0; i--) {
      const p = sparks[i]!;
      p.t += dt;
      if (p.t <= 0) continue;
      const v = Math.hypot(p.vx, p.vy, p.vz);
      p.gone += v * dt;
      if (p.t >= p.life || p.gone > p.free) {
        sparks.splice(i, 1);
        continue;
      }
      const seen = this.balls.length ? this.through(eye, p.x, p.y, p.z) : 1;
      if (p.lamp) {
        head.array.set([p.x, p.y, p.z, p.wide], n * 4);
        tail.array.set([p.x, p.y, p.z, -p.glow * seen], n * 4);
        n++;
        continue;
      }
      const k = Math.exp(-(0.9 + v * 0.035) * dt);
      p.vx *= k;
      p.vy = p.vy * k - 9.8 * dt;
      p.vz *= k;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < p.floor + 0.01 && p.vy < 0) {
        p.y = p.floor + 0.01;
        p.vy *= -0.42;
        p.vx *= 0.6;
        p.vz *= 0.6;
      }
      const left = 1 - p.t / p.life;
      head.array.set([p.x, p.y, p.z, p.wide], n * 4);
      const back = Math.min(TRAIL, p.t);
      tail.array.set([p.x - p.vx * back, p.y - p.vy * back, p.z - p.vz * back, p.glow * left ** 0.7 * seen], n * 4);
      n++;
    }
    if (n) {
      send(head, n);
      send(tail, n);
    }
    return n;
  }
}
