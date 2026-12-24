import * as THREE from 'three';
import type { Side } from './arms.ts';
import type { Loader, Num } from './assets.ts';
import { layeredTexture } from './assets.ts';
import type { Car } from './cars.ts';
import type { Gear, Readings } from './dials.ts';
import { clusterFace, DIAL, FACE, FONT, InfoPanel, LAMPS, NAV_SPLIT, NavPanel, RESTING, signAtlas } from './dials.ts';
import type { Engine } from './engine.ts';
import { LAYER } from './engine.ts';
import type { CabinUniforms } from './materials.ts';
import { OwnShadow } from './shadows.ts';

/** Inside of a vehicle: dashboard, seats, linings, a steering wheel on its column with two fixed places for the hands. */

type V3 = [number, number, number];
type V4 = [number, number, number, number];
interface InMeta {
  name: string;
  /** Eye of the driver, middle of the steering wheel, in the axes of the vehicle: x right, y up, z back. */
  eye: V3;
  hub: V3;
  /** Degrees that the top of the wheel leans away from the driver. */
  lean: number;
  rim: number;
  tube: number;
  /** Frames of the instruments, the display, the plate around the gear lever and the inner mirror, column by column. */
  cluster: number[];
  display: number[];
  gate: number[];
  mirror: number[];
  pivot: V3;
  icons: string[];
  mats: string[];
  /** Share of the light from six sides that reaches the six sides of something held in front of the driver. */
  hold: number[][];
  panes: { side: 0 | 1; plane: V4; edge: V4; y: [number, number] }[];
  parts: Record<string, { c: V3; r: number; tris: number }>;
}
const GROUPS = ['body', 'door', 'sw', 'lever'] as const;
type Group = (typeof GROUPS)[number];
interface Pack {
  meta: InMeta;
  /** Shapes, thin pictures that lie on them, and the shape for shadow maps. */
  solid: Record<Group, THREE.BufferGeometry[]>;
  decal: Record<Group, THREE.BufferGeometry | null>;
}

const KIND = { NONE: 0, GRILLE: 1, CLUSTER: 2, DISPLAY: 3, MIRROR: 4, LAMP: 5, RIBS: 6, PAINT: 7, ICON: 8, STITCH: 9, HOLE: 10 } as const;
const GRAIN = { LEATHER: 0, WEAVE: 1, PLASTIC: 2, CARPET: 3 } as const;
/** Same order as CMATS in tools/cabinkit.py. Colour (linear), roughness, metal, kind | fine relief: which, metres per tile, strength, how much its hollows darken | how well dust sticks, how much the roughness varies. */
const TABLE: readonly (readonly [string, number, number, number, number, number, number, number, number, number, number, number, number])[] = [
  ['hard', 0.043, 0.043, 0.045, 0.52, 0, KIND.NONE, GRAIN.PLASTIC, 0.06, 0.55, 0.25, 1, 0.16],
  ['pad', 0.038, 0.038, 0.04, 0.7, 0, KIND.NONE, GRAIN.LEATHER, 0.075, 0.6, 0.3, 1.15, 0.12],
  ['satin', 0.4, 0.4, 0.41, 0.33, 1, KIND.NONE, GRAIN.PLASTIC, 0.03, 0.06, 0, 0.45, 0.1],
  ['gloss', 0.008, 0.008, 0.009, 0.1, 0, KIND.NONE, GRAIN.PLASTIC, 0.06, 0, 0, 0.8, 0.08],
  ['leather', 0.028, 0.027, 0.027, 0.46, 0, KIND.NONE, GRAIN.LEATHER, 0.055, 0.55, 0.35, 0.35, 0.16],
  ['fabric', 0.092, 0.091, 0.094, 0.95, 0, KIND.NONE, GRAIN.WEAVE, 0.034, 0.9, 0.55, 0.5, 0.03],
  ['bolster', 0.044, 0.044, 0.046, 0.58, 0, KIND.NONE, GRAIN.LEATHER, 0.08, 0.6, 0.35, 0.5, 0.14],
  ['carpet', 0.045, 0.044, 0.042, 0.96, 0, KIND.NONE, GRAIN.CARPET, 0.11, 1, 0.6, 1.4, 0],
  ['mat', 0.016, 0.016, 0.016, 0.8, 0, KIND.RIBS, GRAIN.PLASTIC, 0.05, 0.3, 0.2, 2.1, 0.1],
  ['liner', 0.42, 0.41, 0.38, 0.96, 0, KIND.NONE, GRAIN.CARPET, 0.045, 0.22, 0.12, 0.1, 0],
  ['pillar', 0.3, 0.295, 0.28, 0.7, 0, KIND.NONE, GRAIN.PLASTIC, 0.045, 0.35, 0.12, 0.3, 0.1],
  ['stitch', 0.34, 0.32, 0.27, 0.8, 0, KIND.STITCH, GRAIN.WEAVE, 0.03, 0, 0, 0.2, 0],
  ['belt', 0.028, 0.028, 0.03, 0.62, 0, KIND.NONE, GRAIN.WEAVE, 0.021, 0.8, 0.4, 0.3, 0.05],
  ['rubber', 0.013, 0.013, 0.013, 0.72, 0, KIND.NONE, GRAIN.PLASTIC, 0.05, 0.2, 0.1, 1.3, 0.1],
  ['chrome', 0.6, 0.6, 0.6, 0.13, 1, KIND.NONE, GRAIN.PLASTIC, 0.05, 0, 0, 0.3, 0.05],
  ['gap', 0.004, 0.004, 0.004, 0.92, 0, KIND.HOLE, GRAIN.PLASTIC, 0.05, 0, 0, 0.3, 0],
  ['icon', 0.7, 0.7, 0.7, 0.6, 0, KIND.ICON, GRAIN.PLASTIC, 0.05, 0, 0, 0, 0],
  ['cluster', 0.006, 0.006, 0.007, 0.4, 0, KIND.CLUSTER, GRAIN.PLASTIC, 0.05, 0, 0, 0, 0],
  ['display', 0.004, 0.004, 0.005, 0.09, 0, KIND.DISPLAY, GRAIN.PLASTIC, 0.05, 0, 0, 0.35, 0],
  ['mirror', 0.84, 0.85, 0.85, 0.01, 1, KIND.MIRROR, GRAIN.PLASTIC, 0.05, 0, 0, 0, 0],
  ['buckle', 0.5, 0.02, 0.015, 0.4, 0, KIND.NONE, GRAIN.PLASTIC, 0.05, 0.1, 0, 0.3, 0.05],
  ['lamp', 0.8, 0.78, 0.7, 0.3, 0, KIND.LAMP, GRAIN.PLASTIC, 0.05, 0, 0, 0, 0],
  ['grille', 0.012, 0.012, 0.013, 0.66, 0, KIND.GRILLE, GRAIN.PLASTIC, 0.05, 0.1, 0, 0.9, 0],
  ['paint', 1, 1, 1, 0.36, 0, KIND.PAINT, GRAIN.PLASTIC, 0.05, 0, 0, 0.7, 0.06],
  ['trim', 0.03, 0.03, 0.031, 0.6, 0, KIND.NONE, GRAIN.PLASTIC, 0.05, 0.5, 0.2, 0.9, 0.14],
];
const DECALS: ReadonlySet<string> = new Set(['icon', 'stitch']);
const UNIT = 4;
const RAD = Math.PI / 180;

const CABIN_VERTEX = /* glsl */ `
in vec4 aPos;                // place / 4 m, share of open surroundings
in vec4 aNor;                // direction, number of the material
in vec2 aUv;
in vec4 aIn0;                // root of the share of light from the right, left, above and below that comes in through the windows
in vec4 aIn1;                // the same from behind and from the front, free space close by
uniform vec4 uTab[${TABLE.length * 3}];
uniform vec4 uPaint;
uniform mat4 uCar;           // world to the axes of the vehicle
uniform vec3 uOut[6];        // light around the vehicle on its six sides
#ifdef LEVER
uniform vec4 uGate;          // point of the plate below the lever, angle of the lever
uniform vec3 uGateN;
uniform vec3 uPivot;
#endif
out vec3 vP;
out vec3 vN;
out vec3 vC;                 // place in the axes of the vehicle
out vec3 vO;                 // place and direction in the axes of the part itself, the fine relief sticks to them
out vec3 vM;
out vec2 vUv;
out vec4 vL;                 // light that arrives, own occlusion
out vec4 vD;                 // where most of it comes from, free space close by
flat out vec4 vA;
flat out vec4 vB;
flat out vec4 vE;
void main() {
  vec3 p = aPos.xyz * ${UNIT}., n = aNor.xyz;
  vO = p;
  vM = n;
#ifdef LEVER
  // The cuff stays on its plate and bends, rod and knob turn about the pivot.
  float t = smoothstep(0., 1., clamp((dot(p - uGate.xyz, uGateN) - .002) / .066, 0., 1.)) * uGate.w;
  float cs = cos(t), sn = sin(t);
  p -= uPivot;
  p.yz = vec2(p.y * cs - p.z * sn, p.y * sn + p.z * cs);
  n.yz = vec2(n.y * cs - n.z * sn, n.y * sn + n.z * cs);
  p += uPivot;
#endif
  int k = int(aNor.w * 127. + .5);
  vec4 w = modelMatrix * vec4(p, 1.);
  vP = w.xyz;
  vN = mat3(modelMatrix) * n;
  vC = (uCar * w).xyz;
  vUv = aUv * 4.;
  vA = uTab[k * 3];
  vB = uTab[k * 3 + 1];
  vE = uTab[k * 3 + 2];
  if (int(vB.y + .5) == ${KIND.PAINT}) vA.rgb = uPaint.rgb;
  vec4 a = aIn0 * aIn0, b = aIn1 * aIn1;
  vL = vec4(a.x * uOut[0] + a.y * uOut[1] + a.z * uOut[2] + a.w * uOut[3] + b.x * uOut[4] + b.y * uOut[5], aPos.w);
  const vec3 Y = vec3(.3, .6, .1);
  vec3 d = vec3(a.x * dot(uOut[0], Y) - a.y * dot(uOut[1], Y), a.z * dot(uOut[2], Y) - a.w * dot(uOut[3], Y), b.x * dot(uOut[4], Y) - b.y * dot(uOut[5], Y));
  vD = vec4(transpose(mat3(uCar)) * d / max(dot(vL.rgb, Y), 1e-5), aIn1.z);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const CABIN_FRAGMENT = /* glsl */ `
uniform mat4 modelMatrix;
uniform mat4 uCar;
uniform vec3 uOut[6];
uniform vec3 uFill;
uniform sampler2DArray uGrain;
uniform sampler2D uNoise;
uniform sampler2D uDust;
uniform sampler2D uFace;
uniform sampler2D uInfo;
uniform sampler2D uNav;
uniform sampler2D uPlan;
uniform sampler2D uSigns;
uniform vec4 uState;         // dust, seed, charred, half width
uniform vec4 uPane[4];       // windows as flat pieces: plane
uniform vec4 uEdge[4];       // one edge at the lower and at the upper end, then the other one
uniform vec4 uSpan[4];       // heights, 1 = at the side, share of light that comes through
uniform vec4 uDialAt[4];     // middle, radius, 1 = large
uniform vec4 uNeedle;        // angles
uniform vec4 uGlow;          // print, needles, displays, signs on the switches
uniform int uLamps;
uniform vec4 uMapAt;         // place in the plan, sine and cosine of the heading
uniform vec4 uMapK;          // half height of the view / width of the plan, half width, unused
uniform vec4 uDome;          // place of the lamp in the ceiling, its strength
in vec3 vP;
in vec3 vN;
in vec3 vC;
in vec3 vO;
in vec3 vM;
in vec2 vUv;
in vec4 vL;
in vec4 vD;
flat in vec4 vA;
flat in vec4 vB;
flat in vec4 vE;
out vec4 oColor;
const vec3 DUST = vec3(.44, .365, .265);

/** Share of a bundle of rays that leaves the cabin through its windows, times what the glass lets through. wide: opening of the bundle. */
float windows(vec3 p, vec3 d, float wide) {
  float s = 0.;
  for (int i = 0; i < 4; i++) {
    vec3 q = p, v = d;
    bool side = uSpan[i].z > .5;
    if (side && v.x < 0.) { q.x = -q.x; v.x = -v.x; }
    float dn = dot(uPane[i].xyz, v);
    if (dn < .02) continue;
    float t = (uPane[i].w - dot(uPane[i].xyz, q)) / dn;
    if (t <= 0.) continue;
    vec3 h = q + v * t;
    float e = .012 + wide * t;
    float f = clamp((h.y - uSpan[i].x) / (uSpan[i].y - uSpan[i].x), 0., 1.);
    float a = mix(uEdge[i].x, uEdge[i].y, f), b = mix(uEdge[i].z, uEdge[i].w, f);
    float u = side ? h.z : abs(h.x);
    s += smoothstep(-e, e, h.y - uSpan[i].x) * smoothstep(-e, e, uSpan[i].y - h.y) * smoothstep(-e, e, u - a) * smoothstep(-e, e, b - u) * uSpan[i].w;
  }
  return min(s, 1.);
}
/** The glass behind the front doors is darker. */
float tint(vec3 p, vec3 d) {
  float t = min(((d.x > 0. ? .80 : -.80) - p.x) / (abs(d.x) < 1e-4 ? 1e-4 : d.x), d.y > 1e-4 ? (1.72 - p.y) / d.y : 9.);
  return mix(uSpan[0].w, uSpan[2].w, smoothstep(.08, .22, p.z + d.z * min(t, 3.)));
}
float honey(vec2 q) {
  const vec2 r = vec2(1., 1.7320508);
  vec2 a = mod(q, r) - r * .5, b = mod(q - r * .5, r) - r * .5;
  vec2 g = abs(dot(a, a) < dot(b, b) ? a : b);
  return max(dot(g, vec2(.5, .8660254)), g.x);
}
/** Needle from its axis outwards. x: cover, y: along the needle. */
float needle(vec2 e, float a, float len, float w, float aa) {
  vec2 d = vec2(cos(a), sin(a));
  float l = dot(e, d), s = abs(e.x * d.y - e.y * d.x);
  float k = mix(w, w * .38, clamp(l / len, 0., 1.));
  return smoothstep(k + aa, k - aa, s) * smoothstep(-.17 * len - aa, -.17 * len + aa, l) * smoothstep(len + aa, len - aa, l);
}

#ifdef DECAL
void decal(mat3 F, float dist, inout vec3 c, inout vec3 N, inout float rough, inout float alpha, inout vec3 glow, int kind) {
  if (kind == ${KIND.ICON}) {
    alpha = smoothstep(.08, .72, texture(uSigns, vec2(vUv.x, 1. - vUv.y)).r);
    glow = c * uGlow.w * alpha;
    return;
  }
  // Threads of a seam, 5.2 mm from one to the next, each a little slanted.
  float s = vUv.x / .0052;
  vec2 q = vec2((fract(s) - .5) * 5.2, vUv.y * 1.7);
  q = vec2(q.x * .985 + q.y * .17, q.y * .985 - q.x * .17);
  float d = length(vec2(max(abs(q.x) - 1.55, 0.), q.y)) - .56;
  float aa = max(fwidth(vUv.y) * 1.7, .02);
  float far = smoothstep(.35, 1.6, aa);
  float a = mix(smoothstep(aa * .6, -aa * .6, d), .34, far);
  float dark = mix(smoothstep(.75, -.1, d) * .75, 0., far);
  alpha = max(a, dark);
  N = normalize(N + F[1] * clamp(q.y / .56, -1., 1.) * .9 * a * (1. - far) + F[0] * clamp((abs(q.x) - 1.2) / .9, 0., 1.) * sign(q.x) * .8 * a * (1. - far));
  c *= .78 + .30 * sin((q.x + q.y * 1.6) * 5.2) * (1. - smoothstep(.1, .5, aa));
  c = mix(vec3(.003), c, a / max(alpha, .001));
}
#endif

/** Dials, warning lamps and the small display between the dials. q: metres from the middle of the plate. */
void cluster(vec2 q, mat3 F, inout vec3 c, inout vec3 N, inout float rough, inout float metal, inout float ao, inout vec3 glow) {
  float aa = max(fwidth(q.x), fwidth(q.y)) * .75;
  vec3 f = texture(uFace, vec2(q.x / ${FACE.w} + .5, .5 - q.y / ${FACE.h})).rgb;
  vec3 paint = vec3(.86, .90, .92);
  for (int i = 0; i < 2; i++) {
    vec2 e = q - uDialAt[i].xy;
    float l = length(e), r = uDialAt[i].z;
    float in_ = smoothstep(aa, -aa, l - r * 1.05);
    // Fine turned rings on the plate, a bright ring around it.
    float groove = sin(l * 5200.) * (1. - smoothstep(.0002, .0006, aa));
    c = mix(c, vec3(.011, .0115, .0125), in_);
    N = normalize(N + (F[0] * e.x + F[1] * e.y) / max(l, 1e-4) * groove * .10 * in_ * step(.022, l));
    float ring = smoothstep(.0011 + aa, .0011 - aa, abs(l - r * 1.075));
    c = mix(c, vec3(.42, .42, .43), ring);
    metal = max(metal, ring);
    rough = mix(rough, .26, ring);
    N = normalize(N + (F[0] * e.x + F[1] * e.y) / max(l, 1e-4) * (l - r * 1.075) / .0011 * .8 * ring);
    ao *= 1. - .55 * smoothstep(.0045, .0, abs(l - r * 1.05)) * in_;
  }
  // Red field of the engine speed.
  {
    vec2 e = q - uDialAt[0].xy;
    float l = length(e), a = atan(e.y, e.x) * 57.29578;
    a = a < -90. ? a + 360. : a;
    float v = (a - ${DIAL.rpm.a0}.) / (${DIAL.rpm.a1}. - ${DIAL.rpm.a0}.) * ${DIAL.rpm.max}.;
    float k = smoothstep(.0012 + aa, .0012 - aa, abs(l - uDialAt[0].z * 1.004)) * smoothstep(${DIAL.rpm.red.toFixed(1)} - .01, ${DIAL.rpm.red.toFixed(1)} + .01, v) * smoothstep(${DIAL.rpm.max}.02, ${DIAL.rpm.max}., v);
    c = mix(c, vec3(.55, .02, .012), k);
    glow += vec3(1., .05, .03) * k * uGlow.x * .8;
  }
  c = mix(c, vec3(.52), f.r);
  glow += paint * f.r * uGlow.x;
  // Warning lamps: hardly visible when they are off.
  int id = int(f.b * 15.9375 + .5);
  if (id > 0 && f.g > .01) {
    bool on = ((uLamps >> (id - 1)) & 1) == 1;
    vec3 k = id == 3 ? vec3(.05, .22, 1.) : id == 1 || id == 2 || id == 4 || id == 5 ? vec3(.04, .9, .16) : id == 9 ? vec3(1., .42, .02) : vec3(1., .05, .03);
    c = mix(c, vec3(.016), f.g);
    if (on) glow += k * f.g * uGlow.y * 1.5;
  }
  // Display between the dials.
  vec2 s = (q - vec2(0., -.0065)) / vec2(.0540, .0637) + .5;
  vec2 e = abs(s - .5) - .5 + .04;
  float in_ = smoothstep(.01, -.01, length(max(e, 0.)) - .04);
  if (in_ > 0.) {
    c = mix(c, vec3(.004), in_);
    glow += texture(uInfo, vec2(s.x, 1. - s.y)).rgb * in_ * uGlow.z;
    rough = mix(rough, .16, in_);
  }
  // Needles above everything, each with a soft shadow, and their caps.
  for (int i = 0; i < 4; i++) {
    vec2 m = uDialAt[i].xy, d = q - m;
    float r = uDialAt[i].z, big = uDialAt[i].w, len = r * mix(.92, .90, big), w = mix(.00065, .00105, big);
    float sh = needle(d + vec2(.0006, .0016), uNeedle[i], len, w * 1.8, aa + .0012);
    c *= 1. - .6 * sh;
    float k = needle(d, uNeedle[i], len, w, aa);
    c = mix(c, vec3(.62, .05, .015), k);
    glow = mix(glow, vec3(1., .13, .03) * uGlow.y, k);
    float cap = mix(.0032, .0088, big), l = length(d);
    float o = smoothstep(cap + aa, cap - aa, l);
    c = mix(c, vec3(.010), o);
    glow *= 1. - o;
    float rim = smoothstep(.0007 + aa, .0007 - aa, abs(l - cap * .93));
    c = mix(c, vec3(.32), rim * big);
    metal = max(metal, rim * big);
    N = normalize(N + (F[0] * d.x + F[1] * d.y) / cap * .5 * o * smoothstep(cap * .4, cap, l));
  }
}
/** Map around the vehicle, ahead is up, beside the clock and the compass. q: 0-1 across and up. */
vec3 screen(vec2 q) {
  vec3 o = texture(uNav, vec2(q.x, 1. - q.y)).rgb;
  float aa = fwidth(q.x) / ${NAV_SPLIT};
  if (q.x < ${NAV_SPLIT}) {
    vec2 m = vec2((q.x / ${NAV_SPLIT} - .5) * ${(((NAV_SPLIT * 0.252) / 0.136) * 1).toFixed(4)}, q.y - .40);
    vec2 v = m * uMapK.x;
    // Right and ahead of the vehicle on the plan: x to the east, y to the south.
    vec2 at = uMapAt.xy + v.x * vec2(uMapAt.w, uMapAt.z) + v.y * vec2(uMapAt.z, -uMapAt.w);
    vec3 c = texture(uPlan, at).rgb * (all(lessThan(abs(at - .5), vec2(.5))) ? 1. : .8);
    // Own place: an arrow with a dark rim.
    vec2 a = vec2(abs(m.x), m.y);
    float d = max(dot(a - vec2(0., .060), normalize(vec2(.118, .046))), -(a.y + .034 - a.x * .42));
    c = mix(c, vec3(.004, .010, .014), smoothstep(aa, -aa, d - .012));
    c = mix(c, vec3(.16, .72, 1.), smoothstep(aa, -aa, d));
    o += c;
  }
  return o;
}

void main() {
  vec3 G = normalize(vN), m = normalize(vM);
  if (!gl_FrontFacing) { G = -G; m = -m; }
  vec3 eye = cameraPosition - vP;
  float dist = length(eye);
  vec3 V = eye / dist;
  int kind = int(vB.y + .5);
  vec3 c = vA.rgb;
  float rough = vA.a, metal = vB.x, ao = vL.a, alpha = 1.;
  vec3 N = G, glow = vec3(0.);
  mat3 toWorld = mat3(modelMatrix);
  vec3 up = transpose(mat3(uCar)) * vec3(0., 1., 0.);
  vec4 big = texture(uNoise, vC.xz * .83 + vC.y * .31 + uState.y);

  // Fine relief from the side that the surface faces most, in the axes of the part.
  float h = .5;
  if (vE.x > 0.) {
    vec3 w = m * m;
    w *= w * w;
    w /= w.x + w.y + w.z;
    float f = vB.w;
    float layer = vB.z;
    vec3 dx = dFdx(vO) * f, dy = dFdy(vO) * f, o = vO * f;
    vec3 off = vec3(0.);
#ifdef RICH
    h = 0.;
    float sum = 0.;
    if (w.x > .05) { vec3 t = textureGrad(uGrain, vec3(o.zy, layer), dx.zy, dy.zy).xyz; off += vec3(0., t.y * 2. - 1., t.x * 2. - 1.) * w.x; h += t.z * w.x; sum += w.x; }
    if (w.y > .05) { vec3 t = textureGrad(uGrain, vec3(o.xz, layer), dx.xz, dy.xz).xyz; off += vec3(t.x * 2. - 1., 0., t.y * 2. - 1.) * w.y; h += t.z * w.y; sum += w.y; }
    if (w.z > .05) { vec3 t = textureGrad(uGrain, vec3(o.xy, layer), dx.xy, dy.xy).xyz; off += vec3(t.x * 2. - 1., t.y * 2. - 1., 0.) * w.z; h += t.z * w.z; sum += w.z; }
    off /= sum;
    h /= sum;
#else
    if (w.x > w.y && w.x > w.z) { vec3 t = textureGrad(uGrain, vec3(o.zy, layer), dx.zy, dy.zy).xyz; off = vec3(0., t.y * 2. - 1., t.x * 2. - 1.); h = t.z; }
    else if (w.y > w.z) { vec3 t = textureGrad(uGrain, vec3(o.xz, layer), dx.xz, dy.xz).xyz; off = vec3(t.x * 2. - 1., 0., t.y * 2. - 1.); h = t.z; }
    else { vec3 t = textureGrad(uGrain, vec3(o.xy, layer), dx.xy, dy.xy).xyz; off = vec3(t.x * 2. - 1., t.y * 2. - 1., 0.); h = t.z; }
#endif
    off -= m * dot(off, m);
    N = normalize(toWorld * (m + off * vE.x));
    c *= mix(1., clamp(.45 + 1.1 * h, .5, 1.5), vE.y);
    // Raised grain is polished by use.
    rough += (.5 - h) * vE.w * 1.2;
  }
  rough += (big.g - .5) * vE.w;

#ifdef DECAL
  decal(frameOf(G, vP, vUv), dist, c, N, rough, alpha, glow, kind);
  if (alpha < .01) discard;
#else
  if (kind == ${KIND.GRILLE}) {
    vec2 g = vUv / .0040;
    float k = fwidth(g.x) + fwidth(g.y);
    float hole = mix(1. - smoothstep(.27, .33, honey(g)), .33, smoothstep(.4, 1.3, k));
    c = mix(c, vec3(.0008), hole);
    ao *= 1. - .8 * hole;
    rough = mix(rough, .95, hole);
  } else if (kind == ${KIND.RIBS}) {
    // Raised squares in rows, the hollows hold the sand.
    vec2 g = vUv / .014, d = abs(fract(g) - .5);
    float k = fwidth(g.x) + fwidth(g.y);
    float sq = smoothstep(.40, .33, max(d.x, d.y));
    mat3 F = frameOf(G, vP, vUv);
    vec2 s = (fract(g) - .5) * step(.33, vec2(d.x, d.y)) * step(vec2(d.y, d.x), vec2(d.x, d.y)) * step(max(d.x, d.y), .40);
    N = normalize(N + (F[0] * s.x + F[1] * s.y) * 2.2 * (1. - smoothstep(.2, .8, k)));
    ao *= mix(mix(.62, 1., sq), .85, smoothstep(.3, 1., k));
    h = mix(.15, .85, sq);
  } else if (kind == ${KIND.CLUSTER}) cluster(vUv, frameOf(G, vP, vUv), c, N, rough, metal, ao, glow);
  else if (kind == ${KIND.DISPLAY}) glow = screen(vUv) * uGlow.z;
  else if (kind == ${KIND.LAMP}) glow = vec3(1., .86, .62) * uDome.w * 6.;
  else if (kind == ${KIND.HOLE}) ao = min(ao, .10);
#endif

  // Fine dust that settles on everything that faces up, more of it in corners.
  float face = max(dot(G, up), 0.);
  if (vE.z > 0.) {
    vec3 q = texture(uDust, vC.xz * .39 + vC.y * .17 + uState.y).rgb;
    float fine = texture(uDust, vC.xz * 2.3 + .37).r;
    float D = face * face * (.030 + .085 * big.r) + face * (1. - vL.a) * .16 + .010 * big.b;
    D *= .35 + .75 * q.r + .45 * fine;
    D += face * smoothstep(.90, .99, q.g) * .10;
    D *= vE.z * uState.x * mix(1.35, .75, h);
    D = clamp(D, 0., .7);
    c = mix(c, DUST * (.85 + .3 * q.r), D);
    rough = mix(rough, .94, min(D * 3., 1.));
    metal *= 1. - D;
    glow *= 1. - D * .5;
  }
  rough = clamp(rough, .02, 1.);

  // Light of the surroundings that came in through the windows and was thrown back by the lining.
  vec3 amb = vL.rgb + uFill;
  float gd = max(dot(G, vD.xyz), 0.);
  float rel = clamp(1. + (dot(N, vD.xyz) - dot(G, vD.xyz)) / (gd + .42) * 1.25, .35, 1.9);
  vec3 F0 = mix(vec3(kind == ${KIND.LAMP} ? .05 : .04), c, metal);
  vec3 dif = c * (1. - metal);
  vec3 col = dif * amb * rel * ao;
  float nv = max(dot(N, V), 1e-3), al = max(rough * rough, .002);
  float nl = max(dot(N, uSunDir), 0.);
  if (nl > 0. && dot(G, uSunDir) > 0.) {
    float s = sunAt(vP, G);
    if (s > 0.) col += uSunCol * s * tint(vC, mat3(uCar) * uSunDir) * (dif * nl + specLight(N, V, uSunDir, al, F0)) * mix(1., ao, .6);
  }
  // Mirrored are the bright windows and between them the dark cabin, its ceiling is lighter.
  vec3 R = reflect(-V, N), Rc = mat3(uCar) * R;
  float open = windows(vC, Rc, al * .95);
  float occ = mix(smoothstep(.0, .55, vD.w), 1., .15) * mix(ao, 1., .3);
  // Small things next to it stand in the way of flat views.
  open *= mix(1., smoothstep(-.05, .22, dot(R, G)), .6);
  vec3 inside = (amb * .7 + uFill) * mix(.035, .34, smoothstep(.35, .95, Rc.y));
  // Through the windows the haze above the horizon comes in, the deep blue overhead is behind the roof.
  vec3 Re = R;
  Re.y = mix(Re.y, min(Re.y, .30), smoothstep(.05, .35, rough));
  col += mix(inside, envSample(Re, rough), open) * envBrdf(F0, rough, nv) * occ;
  if (uDome.w > 0.) {
    vec3 L = uDome.xyz - vP;
    float d2 = dot(L, L);
    L *= inversesqrt(d2 + 1e-5);
    vec3 E = vec3(1., .82, .58) * uDome.w / (d2 + .35);
    col += E * (dif * (max(dot(N, L), 0.) * .85 + .15) * ao + specLight(N, V, L, max(al, .03), F0) * occ);
  }
  col += pointLights(Surf(c, N, G, rough, metal, ao), vP, V, F0, dif);
  // Fire leaves soot.
  col *= 1. - .93 * uState.z;
  glow *= 1. - uState.z;
  oColor = vec4(safe(col + glow), alpha);
}`;

/** Textures that every cabin uses. */
interface Look {
  grain: THREE.Texture;
  face: THREE.Texture;
}

function picture(r: THREE.WebGLRenderer, c: HTMLCanvasElement, color: boolean, aniso: number): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.flipY = false;
  t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = aniso;
  r.initTexture(t);
  return t;
}

/** Loads the insides of vehicles and builds them where they are needed. */
export class Cabins {
  private readonly e: Engine;
  private readonly load: Loader;
  private readonly packs = new Map<string, Promise<Pack>>();
  private readonly signs = new Map<string, THREE.Texture>();
  private look: Promise<Look> | null = null;
  private readonly map: THREE.Texture;
  private readonly mapHalf: number;
  private readonly aniso: number;
  /** plan: picture of the village for the displays, half: metres from its middle to its edge. */
  constructor(e: Engine, load: Loader, plan: HTMLCanvasElement, half: number) {
    this.e = e;
    this.load = load;
    this.mapHalf = half;
    this.aniso = Math.min(e.q.aniso, e.r.capabilities.getMaxAnisotropy());
    this.map = picture(e.r, plan, true, this.aniso);
  }

  private textures(): Promise<Look> {
    this.look ??= (async () => {
      const { r, q } = this.e;
      // Figures of the instruments are drawn with the font of the game. Without it the system font does.
      await Promise.race([Promise.all([500, 600, 700].map((w) => document.fonts.load(`${w} 40px ${FONT}`))).catch(() => []), new Promise((f) => setTimeout(f, 2500))]);
      const img = await this.load.image('grain.avif');
      const size = q.tier === 2 ? 512 : 256;
      const a = layeredTexture(r, size, 4, false, this.aniso);
      for (let i = 0; i < 4; i++) {
        const s = await createImageBitmap(img, 0, i * img.width, img.width, img.width, { resizeWidth: size, resizeHeight: size, resizeQuality: 'high', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
        a.put(s, i);
        s.close();
      }
      img.close();
      a.finish();
      return { grain: a.tex, face: picture(r, clusterFace(q.tier === 2 ? 2048 : 1024), false, this.aniso) };
    })();
    return this.look;
  }

  private pack(name: string): Promise<Pack> {
    let p = this.packs.get(name);
    if (!p) {
      p = this.load.pack<InMeta>(`${name}_in.bin`).then((k) => {
        const names = k.meta.mats;
        names.forEach((n, i) => {
          if (TABLE[i]?.[0] !== n) throw new Error(`${name}_in.bin: material ${i} is ${n}, expected ${TABLE[i]?.[0]}`);
        });
        const thin = new Set(names.map((n, i) => (DECALS.has(n) ? i : -1)));
        const solid = {} as Pack['solid'];
        const decal = {} as Pack['decal'];
        for (const g of GROUPS) {
          solid[g] = [];
          decal[g] = null;
          for (const l of [0, 1]) {
            const a = (s: string): Num => k.a[`${g}${l}_${s}`]!;
            const nor = a('n');
            const idx = a('i') as Uint16Array | Uint32Array;
            const parts: [number[], number[]] = [[], []];
            for (let i = 0; i < idx.length; i += 3) parts[thin.has(nor[idx[i]! * 4 + 3]!) ? 1 : 0].push(idx[i]!, idx[i + 1]!, idx[i + 2]!);
            const attributes: [string, THREE.BufferAttribute][] = [
              ['aPos', new THREE.BufferAttribute(a('p'), 4, true)], ['aNor', new THREE.BufferAttribute(nor, 4, true)], ['aUv', new THREE.BufferAttribute(a('u'), 2, true)],
            ];
            const light = new THREE.InterleavedBuffer(a('l'), 8);
            const info = k.meta.parts[`${g}${l}`]!;
            const make = (list: number[]): THREE.BufferGeometry => {
              const b = new THREE.BufferGeometry();
              b.setAttribute('position', attributes[0]![1]);
              for (const [n, x] of attributes) b.setAttribute(n, x);
              b.setAttribute('aIn0', new THREE.InterleavedBufferAttribute(light, 4, 0, true));
              b.setAttribute('aIn1', new THREE.InterleavedBufferAttribute(light, 4, 4, true));
              b.setIndex(new THREE.BufferAttribute(idx instanceof Uint32Array ? new Uint32Array(list) : new Uint16Array(list), 1));
              b.boundingSphere = new THREE.Sphere(new THREE.Vector3(...info.c), info.r);
              return b;
            };
            solid[g].push(make(parts[0]));
            // The far version has no signs and seams, the near ones are small enough for both.
            if (parts[1].length && !decal[g]) decal[g] = make(parts[1]);
          }
        }
        return { meta: k.meta, solid, decal };
      });
      this.packs.set(name, p);
    }
    return p;
  }

  async build(car: Car): Promise<Cockpit> {
    const [pack, look] = await Promise.all([this.pack(car.o.model), this.textures()]);
    const key = pack.meta.icons.join();
    let signs = this.signs.get(key);
    if (!signs) this.signs.set(key, (signs = picture(this.e.r, signAtlas(pack.meta.icons, this.e.q.tier === 2 ? 128 : 64), false, this.aniso)));
    return new Cockpit(this.e, car, pack, look, signs, this.map, this.mapHalf);
  }
}

/** Gear lever: degrees from its middle place, forwards positive. */
const LEVER: Readonly<Record<Gear, number>> = { P: 14.7, R: 5, N: -5, D: -14.7 };
const M = new THREE.Matrix4();
const R3 = new THREE.Matrix3();
const V = new THREE.Vector3();
const W = new THREE.Vector3();

export class Cockpit {
  readonly car: Car;
  readonly meta: InMeta;
  /** In the axes of the vehicle. */
  readonly group = new THREE.Group();
  /** Fixed end of the steering column in the middle of the wheel, leaning with it. */
  readonly column = new THREE.Object3D();
  /** Turns about its own z axis with the steering. The hands hold on to its two children. */
  readonly wheel = new THREE.Object3D();
  readonly grips: Readonly<Record<Side, THREE.Object3D>> = { L: new THREE.Object3D(), R: new THREE.Object3D() };
  /** Shadow map of the cabin for everything inside, null on weak devices. */
  readonly shade: CabinUniforms | null;
  readings: Readings = { ...RESTING };
  /** Height of the piece of land on the display in metres. */
  mapView = 130;
  private readonly e: Engine;
  private readonly own: OwnShadow | null;
  private readonly u: Record<string, THREE.IUniform>;
  private readonly info: InfoPanel;
  private readonly nav: NavPanel;
  private readonly doors: THREE.Object3D[] = [];
  private readonly needles = [0, 0, 0, 0];
  private readonly mapHalf: number;
  private readonly draw = (r: THREE.WebGLRenderer): void => this.shadow(r);
  private stale = true;
  private readonly sun = new THREE.Vector3();
  private lever = LEVER.P;
  private first = true;
  dome = 0;

  constructor(e: Engine, car: Car, pack: Pack, look: Look, signs: THREE.Texture, map: THREE.Texture, mapHalf: number) {
    const { meta } = pack;
    this.e = e;
    this.car = car;
    this.meta = meta;
    this.mapHalf = mapHalf;
    const { tier } = e.q;
    this.own = tier > 0 ? new OwnShadow(tier === 2 ? 2048 : 1024, 1.42, [0, 1.12, 0.05], 2.4) : null;
    const own: CabinUniforms | null = this.own ? { uOwnS: { value: this.own.texture }, uOwnM: { value: this.own.matrix }, uOwnP: { value: new THREE.Vector3(this.own.texel, 1 / this.own.size, 2.5) } } : null;
    this.shade = own;
    this.info = new InfoPanel(tier === 2 ? 384 : 192);
    this.nav = new NavPanel(tier === 2 ? 1024 : 512);
    this.info.draw(this.readings);
    this.nav.draw(this.readings, this.mapView);
    const aniso = Math.min(e.q.aniso, e.r.capabilities.getMaxAnisotropy());
    const gate = M.fromArray(meta.gate);
    const clear = [0.8, 0.74, 0.42, 0.42];
    const dial = (d: { x: number; y: number; r: number }, large: number): THREE.Vector4 => new THREE.Vector4(d.x, d.y, d.r, large);
    this.u = {
      uTab: { value: TABLE.flatMap(([, r, g, b, rough, metal, kind, grain, tile, strength, hollow, dust, vary]) => [new THREE.Vector4(r, g, b, rough), new THREE.Vector4(metal, kind, grain, 1 / tile), new THREE.Vector4(strength, hollow, dust, vary)]) },
      uPaint: car.u.uPaint!, uState: car.u.uState!, uDust: car.u.uDust!,
      uCar: { value: new THREE.Matrix4() }, uOut: { value: Array.from({ length: 6 }, () => new THREE.Vector3()) }, uFill: { value: new THREE.Vector3() },
      uGrain: { value: look.grain }, uFace: { value: look.face }, uSigns: { value: signs }, uPlan: { value: map },
      uInfo: { value: picture(e.r, this.info.canvas, true, aniso) }, uNav: { value: picture(e.r, this.nav.canvas, true, aniso) },
      uPane: { value: meta.panes.map((p) => new THREE.Vector4(...p.plane)) }, uEdge: { value: meta.panes.map((p) => new THREE.Vector4(...p.edge)) }, uSpan: { value: meta.panes.map((p, i) => new THREE.Vector4(p.y[0], p.y[1], p.side, clear[i])) },
      uDialAt: { value: [dial(DIAL.rpm, 1), dial(DIAL.speed, 1), dial(DIAL.heat, 0), dial(DIAL.fuel, 0)] }, uNeedle: { value: new THREE.Vector4() }, uGlow: { value: new THREE.Vector4() }, uLamps: { value: 0 },
      uMapAt: { value: new THREE.Vector4() }, uMapK: { value: new THREE.Vector4() }, uDome: { value: new THREE.Vector4() },
      uGate: { value: new THREE.Vector4(gate.elements[12], gate.elements[13], gate.elements[14], 0) }, uGateN: { value: new THREE.Vector3(gate.elements[8], gate.elements[9], gate.elements[10]) }, uPivot: { value: new THREE.Vector3(...meta.pivot) },
      ...(own ?? {}),
    };
    const base: Record<string, string> = own ? { CABIN: '1', OWN_SHADOW: '1' } : {};
    const material = (thin: boolean, lever: boolean): THREE.ShaderMaterial =>
      e.mats.lit(CABIN_VERTEX, CABIN_FRAGMENT, this.u, {
        side: THREE.DoubleSide, defines: { ...base, ...(thin ? { DECAL: '1' } : {}), ...(lever ? { LEVER: '1' } : {}) },
        ...(thin
          ? { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor }
          : {}),
      });
    const solid = material(false, false);
    const thin = material(true, false);
    const bent = material(false, true);
    const lod = tier === 2 ? 0 : 1;
    const { group, column, wheel } = this;
    column.position.set(...meta.hub);
    column.rotation.x = -meta.lean * RAD;
    column.name = 'SteeringColumn';
    wheel.name = 'SteeringWheel';
    column.add(wheel);
    const hinge = car.model.meta.door.hinge;
    const door = new THREE.Object3D();
    door.position.set(hinge[0], 0, hinge[1]);
    const inner = new THREE.Object3D();
    inner.position.copy(door.position).negate();
    door.add(inner);
    this.doors.push(door);
    group.add(column, door);
    const depth = car.depth;
    for (const [g, to] of [['body', group], ['door', inner], ['sw', wheel], ['lever', group]] as const) {
      const mesh = new THREE.Mesh(pack.solid[g][lod], g === 'lever' ? bent : solid);
      mesh.renderOrder = -90;
      to.add(mesh);
      if (pack.decal[g]) {
        const d = new THREE.Mesh(pack.decal[g]!, thin);
        d.renderOrder = -80;
        to.add(d);
      }
      if (this.own) {
        const s = new THREE.Mesh(pack.solid[g][1], depth);
        s.userData.shade = true;
        to.add(s);
      }
    }
    // Steering wheel seen by the driver: 0 degrees = right, 90 = top.
    for (const [side, deg] of [['L', 167], ['R', 13]] as const) {
      const a = this.grips[side];
      a.name = `SteeringWheel_Grip_${side}`;
      a.position.set(Math.cos(deg * RAD) * meta.rim, Math.sin(deg * RAD) * meta.rim, 0);
      a.rotation.z = deg * RAD;
      wheel.add(a);
    }
    if (this.own) {
      // Roof, pillars and doors of the vehicle keep the sun out.
      const shell = car.shell(1, depth);
      for (const m of [shell.body, shell.door]) m.traverse((x) => (x.userData.shade = true));
      group.add(shell.body);
      inner.add(shell.door);
    }
    group.traverse((x) => {
      if (!(x as THREE.Mesh).isMesh) return;
      x.frustumCulled = false;
      x.layers.set(x.userData.shade ? OwnShadow.LAYER : LAYER.NEAR);
    });
    car.group.add(group);
    e.before.push(this.draw);
    this.update(0);
  }

  /** Radians, positive = to the left, against the clock for the driver. */
  steer(angle: number): void {
    if (this.wheel.rotation.z === angle) return;
    this.wheel.rotation.z = angle;
    this.stale = true;
  }

  /** Something inside has moved, its shadow has to be drawn again. */
  touch(): void {
    this.stale = true;
  }

  /** Radians that the driver's door is open. The outer half of the door is turned by the vehicle. */
  openDoor(angle: number): void {
    for (const d of this.doors) d.rotation.y = -angle;
    this.stale = true;
  }

  set visible(v: boolean) {
    this.group.visible = v;
  }

  /** Light, instruments and displays. Call it before the engine draws. */
  update(dt: number): void {
    const { u, e, car } = this;
    const { shared } = e.mats;
    car.group.updateWorldMatrix(true, false);
    (u.uCar!.value as THREE.Matrix4).copy(car.group.matrixWorld).invert();
    // Light around the vehicle on its six sides, turned from the axes of the world.
    R3.setFromMatrix4(car.group.matrixWorld);
    const out = u.uOut!.value as THREE.Vector3[];
    const zen = shared.uSkyZen!.value as THREE.Vector3;
    const hor = shared.uSkyHor!.value as THREE.Vector3;
    const sun = shared.uSunDir!.value as THREE.Vector3;
    const bounce = shared.uBounceCol!.value as THREE.Vector3;
    const lamp = shared.uLampCol!.value as THREE.Vector3;
    const fill = (u.uFill!.value as THREE.Vector3).set(0, 0, 0);
    for (let i = 0; i < 6; i++) {
      const w = V.set(+(i >> 1 === 0), +(i >> 1 === 1), +(i >> 1 === 2)).multiplyScalar(i & 1 ? -1 : 1).applyMatrix3(R3);
      const p = car.around;
      const a = w.x * w.x;
      const b = w.y * w.y;
      const c = w.z * w.z;
      const L = W.set(0, 0, 0).addScaledVector(p[w.x > 0 ? 0 : 1]!, a).addScaledVector(p[w.y > 0 ? 2 : 3]!, b).addScaledVector(p[w.z > 0 ? 4 : 5]!, c);
      // The roof hides the deep blue overhead, so also what falls down in here is mostly light of the haze.
      const up = THREE.MathUtils.clamp(w.y * 0.25 + 0.2, 0, 1);
      const k = L.x * (1 + 0.22 * (w.x * sun.x + w.z * sun.z));
      out[i]!.set((hor.x + (zen.x - hor.x) * up) * k + bounce.x * L.y + lamp.x * L.z, (hor.y + (zen.y - hor.y) * up) * k + bounce.y * L.y + lamp.y * L.z, (hor.z + (zen.z - hor.z) * up) * k + bounce.z * L.y + lamp.z * L.z);
      fill.addScaledVector(out[i]!, FILL / 6);
    }
    // Thrown to and fro between grey cloth and sandy carpets it has lost most of its colour.
    const grey = fill.x * 0.3 + fill.y * 0.6 + fill.z * 0.1;
    fill.lerp(V.set(grey * 1.06, grey, grey * 0.9), 0.7);
    // Backlit figures follow the brightness outside, so they are readable by day and do not blind at night.
    const day = e.sky.state.level;
    (u.uGlow!.value as THREE.Vector4).set(THREE.MathUtils.clamp(day * 0.42, 0.05, 1), THREE.MathUtils.clamp(day * 0.55, 0.07, 1.3), THREE.MathUtils.clamp(day * 0.5, 0.05, 1.1), day < 0.35 ? 0.03 : 0);
    const r = this.readings;
    const at = (d: { max: number; a0: number; a1: number }, v: number): number => (d.a0 + ((d.a1 - d.a0) * THREE.MathUtils.clamp(v, 0, d.max * 1.02)) / d.max) * RAD;
    const want = [at(DIAL.rpm, r.rpm / 1000), at(DIAL.speed, Math.abs(r.speed)), at(DIAL.heat, r.heat), at(DIAL.fuel, r.fuel)];
    const ease = this.first ? 1 : 1 - Math.exp(-dt * 14);
    want.forEach((w, i) => (this.needles[i]! += (w - this.needles[i]!) * ease));
    (u.uNeedle!.value as THREE.Vector4).set(...(this.needles as V4));
    u.uLamps!.value = LAMPS.reduce((b, l, i) => b | (r.lamps[l.n] ? 1 << i : 0), 0);
    if (this.info.draw(r)) (u.uInfo!.value as THREE.Texture).needsUpdate = true;
    if (this.nav.draw(r, this.mapView)) (u.uNav!.value as THREE.Texture).needsUpdate = true;
    const yaw = -r.heading * RAD;
    const { x, z } = V.setFromMatrixPosition(car.group.matrixWorld);
    const H = this.mapHalf * 2;
    (u.uMapAt!.value as THREE.Vector4).set(x / H + 0.5, z / H + 0.5, -Math.sin(yaw), Math.cos(yaw));
    (u.uMapK!.value as THREE.Vector4).set(this.mapView / H, 0, 0, 0);
    const lever = LEVER[r.gear];
    const l = this.lever + (lever - this.lever) * (this.first ? 1 : 1 - Math.exp(-dt * 16));
    if (Math.abs(l - this.lever) > 0.01) this.stale = true;
    this.lever = l;
    (u.uGate!.value as THREE.Vector4).w = -l * RAD;
    const dome = u.uDome!.value as THREE.Vector4;
    V.set(0, 1.66, -0.2).applyMatrix4(car.group.matrixWorld);
    dome.set(V.x, V.y, V.z, this.dome * 0.16);
    this.first = false;
  }

  private shadow(r: THREE.WebGLRenderer): void {
    if (!this.own || !this.group.visible || !this.car.group.visible) return;
    const { dir } = this.e.sky.state;
    if (!this.stale && this.sun.distanceToSquared(dir) < 1e-7) return;
    this.stale = false;
    this.sun.copy(dir);
    this.car.group.updateMatrixWorld(true);
    this.own.draw(r, this.car.group, dir);
  }

  dispose(): void {
    this.car.group.remove(this.group);
    const i = this.e.before.indexOf(this.draw);
    if (i >= 0) this.e.before.splice(i, 1);
    (this.u.uInfo!.value as THREE.Texture).dispose();
    (this.u.uNav!.value as THREE.Texture).dispose();
    this.own?.dispose();
    this.group.traverse((x) => {
      const m = (x as THREE.Mesh).material as THREE.Material | undefined;
      if (m && m !== this.car.depth) m.dispose();
    });
  }
}
/** Light that is everywhere in the cabin, as a share of the mean light outside. A design choice so that the dashboard stays readable in the sun. */
const FILL = 0.085;
