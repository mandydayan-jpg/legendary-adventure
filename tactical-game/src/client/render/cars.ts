import * as THREE from 'three';
import type { Drive, Pose } from '../../shared/drive.ts';
import { poseAt } from '../../shared/drive.ts';
import { lerp } from '../../shared/math.ts';
import type { Loader, Num } from './assets.ts';
import { texture } from './assets.ts';
import { CHANNELS } from './city.ts';
import type { Engine } from './engine.ts';
import { LAYER } from './engine.ts';
import { BEAM_LAYER } from './lamps.ts';
import { probeTo } from './viewmodel.ts';

/** Vehicles: real panels with gaps, clear coat, dust that lies where it would really gather, glass that shows the seats behind it. */

type V3 = [number, number, number];
interface PartInfo {
  c: V3;
  r: number;
  tris: number;
}
export interface CarMeta {
  name: string;
  length: number;
  width: number;
  height: number;
  /** r: tyre, rim: wheel without it, w: width, x: middle of the wheel, z: height of the hub, front and rear: place along the vehicle. */
  wheel: { r: number; rim: number; w: number; x: number; z: number; front: number; rear: number };
  arch: number;
  /** Boxes x0, x1, y0, y1, z0, z1 in the axes of the vehicle, front towards -z. */
  engine: number[];
  solids: number[][];
  /** Where steam and smoke leave the engine. */
  vent: V3;
  /** Pivots of the wipers on the glass and the radii they sweep. */
  wipe: [number, number, number, number][];
  ground: { w: number; h: number; size: [number, number]; at: [number, number] };
  /** Driver's door: x and z of its hinge, degrees that it opens. */
  door: { hinge: [number, number]; open: number };
  parts: Record<string, PartInfo>;
}
interface Model {
  meta: CarMeta;
  geometry: Record<string, THREE.BufferGeometry>;
  ground: THREE.DataTexture;
}
export interface CarOptions {
  model: string;
  x: number;
  z: number;
  /** Radians, 0 = front to the north, positive turns left. */
  yaw: number;
  paint: PaintName;
  /** How dusty, 1 = a car that is driven on sand every day. */
  dust?: number;
  /** Front wheels turned, degrees to the left. */
  steer?: number;
  seed?: number;
  plate?: string;
}

/** Colours are linear albedo, the last number is the share of metal flakes. */
export const PAINTS = {
  WHITE: [0.6, 0.6, 0.58, 0], SILVER: [0.4, 0.41, 0.42, 0.55], GRAPHITE: [0.1, 0.108, 0.118, 0.5], SAND: [0.4, 0.33, 0.235, 0], BLUE: [0.03, 0.07, 0.15, 0.35], RED: [0.24, 0.024, 0.02, 0.1], BLACK: [0.018, 0.018, 0.02, 0.15], OLIVE: [0.1, 0.105, 0.055, 0],
} as const satisfies Record<string, readonly [number, number, number, number]>;
export type PaintName = keyof typeof PAINTS;

/** Same order as MATS in tools/carkit.py: colour, roughness, metal, clear coat, how well dust sticks, kind of pattern. */
const KIND = { NONE: 0, PAINT: 1, TYRE: 2, MESH: 3, PLATE: 4, CLOTH: 5, GRAIN: 6, BRAKE: 7, HOLE: 8, LIT: 9, BULB: 10, HOUSE: 11 } as const;
const TABLE: readonly (readonly [string, number, number, number, number, number, number, number, number])[] = [
  ['paint', 1, 1, 1, 0.42, 0, 1, 1, KIND.PAINT],
  ['plastic', 0.036, 0.036, 0.035, 0.6, 0, 0, 0.88, KIND.GRAIN],
  ['gloss', 0.01, 0.01, 0.011, 0.35, 0, 0.9, 0.85, KIND.NONE],
  ['rubber', 0.02, 0.02, 0.02, 0.74, 0, 0, 0.95, KIND.NONE],
  ['chrome', 0.62, 0.62, 0.61, 0.13, 1, 0, 0.7, KIND.NONE],
  ['satin', 0.44, 0.44, 0.43, 0.38, 1, 0, 0.8, KIND.NONE],
  ['tyre', 0.026, 0.025, 0.024, 0.84, 0, 0, 1.2, KIND.TYRE],
  ['alloy', 0.4, 0.4, 0.41, 0.34, 1, 0.35, 0.75, KIND.BRAKE],
  ['steel', 0.2, 0.2, 0.2, 0.46, 0.85, 0, 1.1, KIND.BRAKE],
  ['disc', 0.33, 0.3, 0.27, 0.34, 1, 0, 0.6, KIND.BRAKE],
  ['under', 0.028, 0.027, 0.025, 0.9, 0, 0, 1.2, KIND.NONE],
  ['fabric', 0.052, 0.05, 0.048, 0.95, 0, 0, 0.25, KIND.CLOTH],
  ['trim', 0.032, 0.032, 0.032, 0.68, 0, 0, 0.3, KIND.GRAIN],
  ['mirror', 0.86, 0.87, 0.87, 0.02, 1, 0, 0.45, KIND.NONE],
  ['plate', 0.72, 0.55, 0.08, 0.42, 0, 0, 0.8, KIND.PLATE],
  ['redin', 0.24, 0.012, 0.01, 0.35, 0, 0, 0.1, KIND.HOUSE],
  ['amber', 0.72, 0.2, 0.02, 0.32, 0, 0, 0.15, KIND.NONE],
  ['gap', 0.006, 0.006, 0.006, 0.95, 0, 0, 0.3, KIND.HOLE],
  ['led', 0.82, 0.84, 0.85, 0.32, 0, 0, 0.1, KIND.LIT],
  ['liner', 0.03, 0.03, 0.03, 0.78, 0, 0, 1.2, KIND.GRAIN],
  ['mesh', 0.014, 0.014, 0.015, 0.4, 0, 0, 0.8, KIND.MESH],
  ['bulb', 0.6, 0.64, 0.68, 0.04, 0.9, 0, 0.05, KIND.BULB],
  ['canvas', 0.2, 0.175, 0.115, 0.95, 0, 0, 1, KIND.CLOTH],
  ['wood', 0.3, 0.2, 0.115, 0.82, 0, 0, 1, KIND.GRAIN],
  ['cargo', 0.09, 0.105, 0.055, 0.55, 0, 0, 0.9, KIND.GRAIN],
  // Drawn in the glass pass: colour of the tint, share of light that comes through.
  ['glass', 0.02, 0.026, 0.024, 0.42, 0, 0, 0.8, 0],
  ['screen', 0.012, 0.02, 0.017, 0.8, 0, 0, 0.9, 1],
  ['lens', 0.02, 0.02, 0.02, 0.94, 0, 0, 0.7, 2],
  ['red', 0.3, 0.012, 0.01, 0.42, 0, 0, 0.7, 3],
  ['skin2', 0.4, 0.38, 0.35, 0.92, 0, 0, 0.2, KIND.CLOTH],
  // Front side windows, hardly tinted.
  ['pane', 0.012, 0.018, 0.016, 0.74, 0, 0, 0.8, 0],
];
const UNIT = 4;

const CAR_VERTEX = /* glsl */ `
in vec4 aPos;                // place / 4 m, share of open surroundings
in vec4 aNor;                // direction, number of the material
in vec2 aUv;
uniform vec4 uMat[${TABLE.length * 2}];
uniform vec4 uPaint;
uniform vec3 uProbe[6];
out vec3 vP;
out vec3 vN;
out vec2 vUv;
out vec4 vLight;             // sky, sun thrown back, lamps, own occlusion
#ifdef WHEEL
out vec3 vL;
#endif
flat out vec4 vA;
flat out vec4 vB;
void main() {
  vec3 p = aPos.xyz * ${UNIT}.;
  int k = int(aNor.w * 127. + .5);
  vec4 w = modelMatrix * vec4(p, 1.);
  vP = w.xyz;
  vN = normalize(mat3(modelMatrix) * aNor.xyz);
  vUv = aUv * 4.;
  vA = uMat[k * 2];
  vB = uMat[k * 2 + 1];
  if (k == 0) {
    vA.rgb = uPaint.rgb;
    vB.x = uPaint.a;
  }
  vec3 q = vN * vN;
  vLight = vec4(q.x * uProbe[vN.x > 0. ? 0 : 1] + q.y * uProbe[vN.y > 0. ? 2 : 3] + q.z * uProbe[vN.z > 0. ? 4 : 5], aPos.w);
#ifdef WHEEL
  vL = p;
#endif
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

/** Where dust and dried mud lie on a vehicle. o: place in the axes of the vehicle, x right, y forward, z up. m: direction in the same axes. */
const DIRT = /* glsl */ `
uniform sampler2D uNoise;
uniform mat4 uToCar;
uniform vec4 uWh;            // front axle, rear axle, height of the hubs, radius of the arches
uniform vec4 uState;         // dust, seed, charred, half width
const vec3 DUST = vec3(.44, .365, .265);
uniform sampler2D uDust;      // red: film, green: dried splashes, blue: runs of water, 2.56 m wide
/** Wide, soft differences between places on the vehicle. */
vec4 cloud(vec3 o, vec3 w) {
  float s = uState.y + o.x * .17;
#ifdef RICH
  return texture(uNoise, o.yz * .41 + s) * w.x + texture(uNoise, o.xz * .41 + s * 1.7) * w.y + texture(uNoise, o.xy * .41 + s * .6) * w.z;
#else
  return texture(uNoise, vec2(o.y + o.x * .83, o.z * 1.07 + o.x * .57) * .41 + s);
#endif
}
vec3 dustAt(vec3 o, vec3 w, float f) {
  vec2 s = fract(uState.y * vec2(1.37, 2.71)) + o.x * vec2(.13, 0.);
#ifdef RICH
  return texture(uDust, o.yz * f + s).rgb * w.x + texture(uDust, o.xz * f + s.yx).rgb * w.y + texture(uDust, o.yx * f + s * 1.7).rgb * vec3(1., 1., .0) * w.z + vec3(0., 0., .5) * w.z;
#else
  return texture(uDust, vec2(o.y + o.x * .9, o.z + o.x * .2 * w.z) * f + s).rgb;
#endif
}
/** x: dry film that lies everywhere, y: thick dirt thrown up by the wheels, z: runs left by water. a: wide clouds, q: the dust picture. */
vec3 dirtAt(vec3 o, vec3 m, float occ, vec4 a, vec3 q) {
  float up = max(m.z, 0.);
  float side = 1. - abs(m.z);
  // The wheels throw sand up around the arches and backwards along the sills.
  float spray = 0.;
  for (int i = 0; i < 2; i++) {
    vec2 d = vec2(o.y - (i == 0 ? uWh.x : uWh.y), o.z - uWh.z);
    float r = length(d) - uWh.w;
    float back = smoothstep(.20, -.40, d.x);
    float ring = smoothstep(.20 + .14 * (a.r - .5) + .14 * back, -.06, r);
    float fan = back * smoothstep(-1.75, -.20, d.x) * smoothstep(.40, -.16, o.z - .40 - .24 * (a.g - .5) - .12 * d.x);
    spray = max(spray, max(ring * (.40 + .45 * back), fan));
  }
  float low = smoothstep(1.05, .34, o.z + (a.r - .5) * .26);
  float rear = smoothstep(.35, .95, -m.y) * smoothstep(1.45, .45, o.z);
  float film = .028 + .035 * a.b + side * (.005 + .10 * smoothstep(1.15, .48, o.z)) + rear * .16;
  film += up * up * (.09 + .10 * smoothstep(.35, .70, a.r));
  film *= mix(1., .55 + .9 * q.b, side * .75);
  // It stays longest where nothing rubs: in gaps, corners and hollows.
  film += smoothstep(.80, .34, occ) * .24 * (.4 + .6 * step(-.3, m.z));
  float mud = low * mix(low, 1., .5) * .46 + spray * .52;
  // Thick places are covered evenly, thin ones break up into grains.
  float thin = .74 + .52 * q.r;
  film *= mix(1., thin, .55);
  mud = clamp(mud * mix(thin, 1., mud), 0., 1.);
  float wet = clamp(max(low * .55, spray) * .62 + rear * .22 + .02, 0., .9);
  mud = max(mud, smoothstep(1. - wet, 1.10 - wet, q.g) * (.35 + .35 * wet) * step(-.5, m.z));
  return vec3(clamp(film * uState.x, 0., .8), clamp(mud * uState.x, 0., .92), q.b);
}
`;

const CAR_FRAGMENT = /* glsl */ `
${DIRT}
uniform sampler2D uPlate;
in vec3 vP;
in vec3 vN;
in vec2 vUv;
in vec4 vLight;
#ifdef WHEEL
in vec3 vL;
#endif
flat in vec4 vA;
flat in vec4 vB;
out vec4 oColor;

/** Relief from a height in metres. */
vec3 raised(vec3 N, float h) {
  vec3 x = dFdx(vP), y = dFdy(vP);
  vec3 a = cross(y, N), b = cross(N, x);
  float d = dot(x, a);
  return normalize(abs(d) * N - sign(d) * (dFdx(h) * a + dFdy(h) * b));
}
float band(float x, float a, float b, float e) {
  return smoothstep(a - e, a + e, x) * smoothstep(b + e, b - e, x);
}
float honey(vec2 q) {
  const vec2 r = vec2(1., 1.7320508);
  vec2 a = mod(q, r) - r * .5, b = mod(q - r * .5, r) - r * .5;
  vec2 g = abs(dot(a, a) < dot(b, b) ? a : b);
  return max(dot(g, vec2(.5, .8660254)), g.x);
}
void main() {
  vec3 G = normalize(vN);
  if (!gl_FrontFacing) G = -G;
  vec3 V = normalize(cameraPosition - vP);
  vec3 o = (uToCar * vec4(vP, 1.)).xyz;
  vec3 m = mat3(uToCar) * G;
  vec3 w = m * m;
  w *= w;
  w /= w.x + w.y + w.z;
  int kind = int(vB.w + .5);
  float occ = vLight.w;
  vec4 a = cloud(o, w);
  vec3 q = dustAt(o, w, .390625);
  float close = 1. - smoothstep(1., 5., length(cameraPosition - vP));
  vec3 fine = close > 0. ? dustAt(o + .37, w, 2.1) : vec3(.5);
  // Seen from near by, grains appear that the wide picture cannot hold.
  q.r = mix(q.r, clamp(q.r + (fine.r - .5) * .45, 0., 1.), close);

  vec3 c = vA.rgb;
  float rough = vA.a, metal = vB.x, coat = vB.y;
  vec3 N = G;
  float ao = occ;

#ifdef WHEEL
  // Inside of the arch and next to the ground.
  float inside = smoothstep(-.02, .15, uState.w - abs(o.x));
  ao *= 1. - .78 * inside * (.30 + .70 * smoothstep(-.20, .30, o.z - uWh.z));
  ao *= mix(.5, 1., smoothstep(.0, .17, o.z));
  occ = ao;
#endif
  vec3 dirt = dirtAt(o, m, occ, a, q);
  float D = 1. - (1. - dirt.x) * (1. - dirt.y);

  if (kind == ${KIND.TYRE}) {
#ifdef WHEEL
    float r = length(vL.yz), ang = atan(vL.z, vL.y);
    float wall = smoothstep(.35, .75, abs(m.x));
    float s = (r - uTyre.x) / (uTyre.y - uTyre.x);
    // Rings and fine ribs of the side wall.
    float fade = 1. - smoothstep(.0012, .0045, fwidth(r));
    float h = .0011 * band(s, .135, .21, .014) + .0013 * band(s, .625, .67, .012) + .0008 * band(s, .405, .43, .010);
    h += .0004 * sin(ang * 230.) * band(s, .25, .38, .012) * smoothstep(.45, .55, abs(fract(ang * .31831 + .1) - .5) * 2.);
    h += .0008 * smoothstep(.34, .50, abs(fract(ang * 5.2521) - .5) * 2.) * band(s, .49, .57, .012) * smoothstep(.50, .60, abs(fract(ang * .31831 + .37) - .5) * 2.);
    if (fade * wall > .01) N = normalize(mix(N, raised(N, h), wall * fade));
    c *= .85 + .5 * q.r;
    // Sand packed into the grooves, the running surface is rubbed clean.
    float groove = smoothstep(.80, .30, vLight.w) * (1. - wall);
    float tan = mix(.12 + .08 * smoothstep(.75, .95, s), .14 + .26 * smoothstep(.30, 1., s), wall) + (q.r - .5) * .16 + (a.g - .5) * .14;
    // Raised rings are rubbed clean first.
    tan *= 1. - .45 * wall * clamp(h * 900., 0., 1.);
    D = clamp(max(tan * uState.x, groove * (.38 + .3 * q.r) * uState.x), 0., .9);
#endif
  } else if (kind == ${KIND.MESH}) {
    vec2 q = vUv / .0135;
    float e = honey(q), k = fwidth(q.x) + fwidth(q.y);
    float bar = mix(smoothstep(.36, .42, e), .34, smoothstep(.25, .9, k));
    c = mix(vec3(.0015), c, bar);
    ao *= .25 + .75 * bar;
    D *= bar;
    N = normalize(mix(raised(N, .004 * smoothstep(.30, .5, e)), N, smoothstep(.2, .6, k)));
  } else if (kind == ${KIND.PLATE}) {
    c = mix(c, vec3(.012), texture(uPlate, vUv).r);
  } else if (kind == ${KIND.GRAIN}) {
    if (close > .02) N = raised(N, .00035 * fine.r * close);
    // The sun has bleached the plastic on top.
    c = mix(c, c * 1.7 + .008, max(m.z, 0.) * (.3 + .5 * a.r));
    rough += (q.r - .5) * .22;
  } else if (kind == ${KIND.CLOTH}) {
    if (close > .02) N = raised(N, .0006 * fine.g * close);
    c *= .85 + .3 * q.r;
  } else if (kind == ${KIND.BRAKE}) {
    // Brown dust of the brakes.
    float k = smoothstep(.25, .8, a.r * .6 + (1. - occ) * .7);
    c = mix(c, vec3(.075, .045, .028), k * .55);
    metal *= 1. - .55 * k;
    rough = mix(rough, .75, k * .6);
  } else if (kind == ${KIND.HOLE}) ao = min(ao, .12);

  // Dirt has a colour, a grain and no shine.
  D *= vB.z;
  D = clamp(D, 0., .95);
  float thick = clamp(dirt.y * vB.z, 0., 1.);
  vec3 soil = DUST * mix(vec3(1.), vec3(.68, .63, .56), thick * (.55 + .45 * a.g)) * (.84 + .30 * q.r);
  // Darker rims where the runs dried.
  float line = smoothstep(.60, .72, dirt.z) * (1. - smoothstep(.74, .90, dirt.z)) * (1. - abs(m.z)) * smoothstep(.45, .95, o.z);
  c = mix(c, c * vec3(.80, .75, .68), line * .5 * vB.z * uState.x);
  c = mix(c, soil, D);
  metal *= 1. - D;
  rough = mix(rough, .93, D);
  coat *= 1. - .92 * D;

  // Fire leaves sooty metal, brown where it got hottest and pale with ash on top. It began in the engine and reached the tail last.
  float ch = uState.z * smoothstep(.0, .35, uState.z * 1.25 - .35 + .5 * a.r) * mix(.58, 1., smoothstep(-2.9, -.9, o.y + (a.r - .5) * 1.6));
  if (ch > 0.) {
    vec3 soot = mix(vec3(.022, .020, .019), vec3(.082, .050, .034), smoothstep(.30, .85, q.r * .45 + a.g * .55) * step(.5, float(kind != ${KIND.TYRE})));
    soot = mix(soot, vec3(.19, .175, .16), smoothstep(.45, 1., a.b * .7 + q.r * .3) * smoothstep(-.1, .8, m.z) * .7);
    c = mix(c, soot, ch);
    metal *= 1. - ch;
    rough = mix(rough, .9, ch);
    coat *= 1. - ch;
  }

  Baked bk = Baked(vLight.x, vLight.y, vLight.z);
  float wet = uAir.x * smoothstep(.22, .6, bk.sky) * (.35 + .65 * max(G.y, 0.));
  c *= 1. - .30 * wet * D;
  rough = mix(rough, .25, wet * .6);

  // Fine waves of the sheet and the paint keep reflections from being perfect.
  if (kind == ${KIND.PAINT}) N = normalize(N + (a.gba - .5) * .012 + (fine - .5) * .010 * close);
  float nv = max(dot(N, V), 1e-3);
  vec3 F0 = mix(vec3(.04), c, metal);
  vec3 dif = c * (1. - metal);
  float al = max(rough * rough, .0025);
  vec3 col = dif * ambient(bk, N, G) * ao;
  float nl = max(dot(N, uSunDir), 0.);
  float sh = nl > 0. && dot(G, uSunDir) > 0. ? sunAt(vP, G) : 0.;
  // The inner sides of gaps and pockets are too small for the shadow maps.
  sh *= smoothstep(.02, .34, vLight.w);
  if (sh > 0.) col += uSunCol * sh * (dif * nl + specLight(N, V, uSunDir, al, F0));
  // What is mirrored below the horizon is mostly the ground in the shade of the vehicle itself.
  vec3 R = reflect(-V, N);
  float self = mix(1., .42, smoothstep(.0, -.5, R.y) * smoothstep(1.3, .25, o.z));
  float ro = clamp(bk.sky * 1.5 + bk.lamp * .5, 0., 1.);
  ro = mix(ro, 1., .15) * smoothstep(.0, .75, ao) * self;
  col += envSample(R, rough) * envBrdf(F0, rough, nv) * ro;
  col += pointLights(Surf(c, N, G, rough, metal, ao), vP, V, F0, dif);
  if (coat > .003) {
    // Clear coat: a second, sharp mirror above the colour. Where film and scratches lie it turns matt.
    float cr = clamp(.045 + .30 * dirt.x * (.5 + q.r) + .05 * a.g, .03, .5);
    cr = mix(cr, .04, wet);
    float f = (.04 + .96 * pow(1. - nv, 5.)) * coat;
    col = col * (1. - f) + envSample(R, cr) * f * ro;
    if (sh > 0.) col += uSunCol * sh * specLight(N, V, uSunDir, max(cr * cr, .0016), vec3(.04)) * coat;
  }
  // Lamps, front ones ahead of the middle of the vehicle.
  if (kind == ${KIND.LIT}) col += o.y > 0. ? uLit.x * vec3(5., 5.2, 5.5) : uLit.y * vec3(8., .16, .07);
  else if (kind == ${KIND.HOUSE}) col += uLit.y * vec3(.6, .012, .006);
  else if (kind == ${KIND.BULB}) {
    if (o.y > 0. && o.z > .8) {
      // The ball of a projector: from inside of the beam it blinds, from above it is only bright.
      vec3 e = mat3(uToCar) * V;
      col += uLit.x * vec3(.96, .98, 1.) * (1.2 + 3. * nv * nv + (e.y > .05 ? 24. * dipped(e.x / e.y, e.z / e.y, .011) : 0.));
    } else if (o.y < 0. && abs(o.x) > .5) col += uLit.z * vec3(4., 4.1, 4.2);
  }
  oColor = vec4(fog(safe(col), vP), 1.);
}`;

const GLASS_FRAGMENT = /* glsl */ `
${DIRT}
uniform vec4 uWipe[2];
in vec3 vP;
in vec3 vN;
in vec2 vUv;
in vec4 vLight;
flat in vec4 vA;
flat in vec4 vB;
out vec4 oColor;
void main() {
  if (uState.z > .3) discard;
  vec3 V = normalize(cameraPosition - vP);
  vec3 G = normalize(vN);
  bool back = dot(G, V) < 0.;
  vec3 o = (uToCar * vec4(vP, 1.)).xyz;
  // The dust lies on the outer face.
  vec3 m = mat3(uToCar) * G;
  if (back) G = -G;
  vec3 w = m * m;
  w /= w.x + w.y + w.z;
  int kind = int(vB.w + .5);
  vec4 a = cloud(o, w);
  vec3 q = dustAt(o, w, .390625);
  vec3 dirt = dirtAt(o, m, max(vLight.w, .8), a, q);
  float D = (dirt.x * .55 + dirt.y * .6) * vB.z;
  if (kind == 1) {
    // The wipers have cleaned two sectors and pushed the dust to their edges.
    float clean = 0., rim = 0.;
    for (int i = 0; i < 2; i++) {
      vec2 d = vUv - uWipe[i].xy;
      float r = length(d), t = atan(d.y, d.x);
      float e = min(min(r - uWipe[i].z, uWipe[i].w - r), min(t - .05, 1.50 - t) * max(r, .05));
      clean = max(clean, smoothstep(-.004, .008, e));
      rim = max(rim, smoothstep(.030, .0, abs(e + .008)) * (.3 + .9 * a.r));
    }
    D = mix(D + (.02 + .07 * q.r + rim * .07) * uState.x, D * .10 + .006 + .02 * q.r, clean);
  } else D += (.015 + .03 * q.r + .05 * smoothstep(.60, .95, dirt.z) + .25 * smoothstep(.90, .98, q.g)) * uState.x;
  D = clamp(D, 0., .88);
  // Seen from the seats the thin film in front of the bright street is hardly noticed.
  if (back) D *= .34;

  // Panes are never perfectly flat, mirrored walls bend a little.
  vec3 N = normalize(G + (a.gbr - .5) * .014);
  float nv = max(dot(N, V), .02);
  float f = .043 + .957 * pow(1. - nv, 5.);
  // Both faces of the pane reflect.
  float F = 2. * f / (1. + f);
  Baked bk = Baked(vLight.x, vLight.y, vLight.z);
  vec3 R = reflect(-V, N);
  float ro = mix(clamp(bk.sky * 1.5 + bk.lamp * .5, 0., 1.), 1., .2) * smoothstep(.0, .6, vLight.w);
  // The inner face mirrors the dark cabin, not the street.
  vec3 refl = back ? ambient(bk, vec3(0., 1., 0.), vec3(0., 1., 0.)) * F * .012 : envSample(R, .004 + .10 * D) * F * ro;
  float s = sunAt(vP, dot(G, uSunDir) > 0. ? G : -G);
  float nl = dot(N, uSunDir);
  if (s > 0. && nl > 0. && !back) refl += uSunCol * s * specLight(N, V, uSunDir, mix(.0016, .02, D), vec3(.05));
  // Dust is lit from outside and also glows a little when the sun stands behind it.
  vec3 soil = DUST * (.85 + .3 * q.r);
  vec3 lit = soil * (ambient(bk, N, G) * vLight.w + uSunCol * s * (max(nl, 0.) + .30 * max(-nl, 0.)));
  float T = vA.a * (1. - F) * (1. - D);
  vec3 body = vA.rgb * (ambient(bk, N, G) * vLight.w + uSunCol * s * max(nl, 0.) * .6) * (1. - vA.a) * (back ? .25 : 1.);
  vec3 col = refl * (1. - .8 * D) + lit * D + body * (1. - D);
  col += pointLights(Surf(soil * D, N, G, .1, 0., 1.), vP, V, vec3(.045), soil * D);
  // Lamps shine through their covers and through the dust on them.
  if (kind == 3) col += uLit.y * vec3(.9, .02, .012) * (.4 + .6 * nv);
  else if (kind == 2 && o.y > 0.) col += uLit.x * (.02 + soil * D * 1.6);
  vec4 h = airAt(vP);
  oColor = vec4(mix(safe(col), h.rgb * (1. - T), h.a), 1. - T);
}`;

/** Darkens the light of the sky on the ground around a vehicle, not the sun, which has its own shadow. */
const CONTACT = {
  vertex: /* glsl */ `
in vec2 uv2;
out vec2 vUv;
out vec3 vP;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.);
  vP = w.xyz;
  vUv = uv2;
  gl_Position = projectionMatrix * viewMatrix * w;
}`,
  fragment: /* glsl */ `
uniform sampler2D uGround;
uniform vec3 uProbe[6];
in vec2 vUv;
in vec3 vP;
out vec4 oColor;
void main() {
  float o = texture(uGround, vUv).r;
  vec3 N = vec3(0., 1., 0.);
  Baked b = Baked(uProbe[2].x, uProbe[2].y, uProbe[2].z);
  vec3 A = ambient(b, N, N) + 1e-4;
  vec3 S = uSunCol * sunAt(vP, N) * max(uSunDir.y, 0.);
  vec3 f = (A * o + S) / (A + S);
  oColor = vec4(mix(f, vec3(1.), airAt(vP).a), 1.);
}`,
};

interface Mats {
  body: THREE.ShaderMaterial;
  wheel: THREE.ShaderMaterial;
  glass: THREE.ShaderMaterial;
}
export interface Car {
  readonly o: Required<CarOptions>;
  readonly model: Model;
  /** Origin on the ground between the axles, front towards -z. */
  readonly group: THREE.Group;
  readonly shadow: THREE.Group;
  /** Charred share, 0-1. */
  burnt: number;
  /** Head lamps, rear and brake lamps, reversing lamps: 0-1 each. */
  lit: number;
  tail: number;
  back: number;
  /** Radians that the driver's door is open. */
  open: number;
  /** The simple seats and dashboard are drawn. Off while the full cabin takes their place. */
  simple: boolean;
  /** Uniforms that the cabin shares with the outside: paint, dust, state. */
  readonly u: Readonly<Record<string, THREE.IUniform>>;
  /** Light around the vehicle from the six sides of the world: sky, sun thrown back, lamps. */
  readonly around: readonly THREE.Vector3[];
  /** Material for shadow maps. */
  readonly depth: THREE.ShaderMaterial;
  /** Shapes of the closed body and of the driver's door without glass, for a shadow map of the cabin. */
  shell(lod: 1 | 2, material: THREE.Material): { body: THREE.Mesh; door: THREE.Mesh };
}
interface Own extends Car {
  lods: THREE.Object3D[];
  hinges: THREE.Object3D[];
  plain: THREE.Object3D[];
  /** Every picture of the four wheels: in each detail and in the shadow maps. n: front right, front left, rear right, rear left. The left ones are the right ones turned round. */
  wheels: { mesh: THREE.Mesh; n: number; left: boolean; base: number }[];
  /** What was shown last: place and attitude, then height, roll and turn of each wheel. */
  readonly at: Pose;
  readonly rolls: Float64Array;
  /** Shapes in the shadow map of the whole village, which is drawn once and then kept. A vehicle that is on its way is left out there. */
  far: THREE.Object3D[];
  moving: boolean;
  /** Pictures since it moved the last time. */
  still: number;
  doorAt: number;
  mats: Mats;
  contact: THREE.Mesh;
  state: THREE.Vector4;
  lamp: THREE.Vector3;
  probe: THREE.Vector3[];
  light: Float32Array;
  lod: number;
}

export class Cars {
  readonly list: Car[] = [];
  private readonly e: Engine;
  private readonly load: Loader;
  private readonly models = new Map<string, Promise<Model>>();
  private readonly table: THREE.Vector4[];
  private readonly heightAt: (x: number, z: number) => number;
  private readonly depth: THREE.ShaderMaterial;
  private dust: Promise<THREE.Texture> | null = null;
  private frame = 0;
  constructor(e: Engine, load: Loader, heightAt: (x: number, z: number) => number) {
    this.e = e;
    this.load = load;
    this.heightAt = heightAt;
    this.table = TABLE.flatMap(([, r, g, b, rough, metal, coat, dust, kind]) => [new THREE.Vector4(r, g, b, rough), new THREE.Vector4(metal, coat, dust, kind)]);
    this.depth = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, side: THREE.DoubleSide, colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1.6, polygonOffsetUnits: 3,
      vertexShader: `in vec4 aPos; void main() { gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(aPos.xyz * ${UNIT}., 1.); }`, fragmentShader: 'void main() {}',
    });
  }

  private model(name: string): Promise<Model> {
    let p = this.models.get(name);
    if (!p) {
      p = this.load.pack<CarMeta>(`${name}.bin`).then((k) => {
        const geometry: Record<string, THREE.BufferGeometry> = {};
        for (const [part, info] of Object.entries(k.meta.parts)) {
          const a = (s: string): Num => k.a[`${part}_${s}`]!;
          const g = new THREE.BufferGeometry();
          const pos = new THREE.BufferAttribute(a('p'), 4, true);
          g.setAttribute('position', pos);
          g.setAttribute('aPos', pos);
          g.setAttribute('aNor', new THREE.BufferAttribute(a('n'), 4, true));
          g.setAttribute('aUv', new THREE.BufferAttribute(a('u'), 2, true));
          g.setIndex(new THREE.BufferAttribute(a('i'), 1));
          g.boundingSphere = new THREE.Sphere(new THREE.Vector3(...info.c), info.r);
          geometry[part] = g;
        }
        const { w, h } = k.meta.ground;
        const t = new THREE.DataTexture(k.a.ground as Uint8Array<ArrayBuffer>, w, h, THREE.RedFormat);
        t.minFilter = THREE.LinearMipmapLinearFilter;
        t.magFilter = THREE.LinearFilter;
        t.generateMipmaps = true;
        t.unpackAlignment = 1;
        t.needsUpdate = true;
        return { meta: k.meta, geometry, ground: t };
      });
      this.models.set(name, p);
    }
    return p;
  }

  async add(options: CarOptions): Promise<Car> {
    const o: Required<CarOptions> = { dust: 1, steer: 0, seed: this.list.length * 0.37 + 0.13, plate: plateNumber(this.list.length), ...options };
    this.dust ??= this.load.image(this.e.q.tier === 2 ? 'dust.avif' : 'dust_s.avif').then((i) => texture(this.e.r, i, { repeat: true, aniso: this.e.q.aniso }));
    const [model, dust] = await Promise.all([this.model(o.model), this.dust]);
    const { meta, geometry } = model;
    const { mats } = this.e;
    const W = meta.wheel;
    const group = new THREE.Group();
    this.stand(group, o, meta);
    const probe = Array.from({ length: 6 }, () => new THREE.Vector3());
    const state = new THREE.Vector4(o.dust, o.seed, 0, meta.width / 2);
    const lamp = new THREE.Vector3();
    // World to the axes of the vehicle: x right, y forward, z up.
    const toCar = new THREE.Matrix4().copy(AXES).multiply(M.copy(group.matrixWorld).invert());
    const wipe = [0, 1].map((i) => new THREE.Vector4(...(meta.wipe[i] ?? [0, -9, 0, 0])));
    const own: Record<string, THREE.IUniform> = {
      uMat: { value: this.table }, uDust: { value: dust }, uPaint: { value: new THREE.Vector4(...PAINTS[o.paint]) }, uProbe: { value: probe }, uState: { value: state }, uToCar: { value: toCar },
      uWh: { value: new THREE.Vector4(-W.front, -W.rear, W.z, meta.arch) }, uTyre: { value: new THREE.Vector2(W.rim, W.r) }, uPlate: { value: plateTexture(o.plate) }, uLit: { value: lamp }, uWipe: { value: wipe },
    };
    const head = 'uniform vec3 uLit;           // head lamps, rear and brake lamps, reversing lamps\nuniform vec2 uTyre;\n';
    const m: Mats = {
      body: mats.lit(CAR_VERTEX, head + CAR_FRAGMENT, own, { side: THREE.FrontSide }),
      wheel: mats.lit(CAR_VERTEX, head + CAR_FRAGMENT, own, { side: THREE.FrontSide, defines: { WHEEL: '1' } }),
      glass: mats.lit(CAR_VERTEX, head + GLASS_FRAGMENT, own, {
        side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
        blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      }),
    };
    const shadow = new THREE.Group();
    shadow.matrixAutoUpdate = false;
    shadow.matrix.copy(group.matrix);
    const part = (g: string, l: number): THREE.BufferGeometry | undefined => geometry[`${g}${l}`];
    const rolling: Own['wheels'] = [];
    const wheels = (l: number, material: THREE.Material): THREE.Mesh[] =>
      [0, 1, 2, 3].map((i) => {
        const w = new THREE.Mesh(part('wheel', l), material);
        const left = i & 1;
        w.position.set(left ? -W.x : W.x, W.z, i < 2 ? W.front : W.rear);
        w.rotation.order = 'YXZ';
        const base = (i * 1.7 + o.seed * 5) % 6.28;
        w.rotation.set(base, (left ? Math.PI : 0) + (i < 2 ? (o.steer * Math.PI) / 180 : 0), 0);
        rolling.push({ mesh: w, n: i, left: left === 1, base });
        return w;
      });
    const hinges: THREE.Object3D[] = [];
    const plain: THREE.Object3D[] = [];
    /** Turns about the hinge of the driver's door, what is added to it keeps the axes of the vehicle. */
    const hinge = (to: THREE.Object3D): THREE.Object3D => {
      const [x, z] = meta.door.hinge;
      const pivot = new THREE.Object3D();
      pivot.position.set(x, 0, z);
      const inner = new THREE.Object3D();
      inner.position.set(-x, 0, -z);
      pivot.add(inner);
      to.add(pivot);
      hinges.push(pivot);
      return inner;
    };
    const lods = [0, 1, 2].map((l) => {
      const q = new THREE.Group();
      // The driver's door and the simple cabin are packed as parts of their own.
      const d = part('door', l) ? hinge(q) : q;
      for (const n of ['body', 'door', 'cabin', 'dcabin']) {
        const g = part(n, l);
        if (!g) continue;
        const x = new THREE.Mesh(g, m.body);
        (n.startsWith('d') ? d : q).add(x);
        if (n.endsWith('cabin')) plain.push(x);
      }
      q.add(...wheels(l, m.wheel));
      for (const n of ['glass', 'dglass']) {
        const p = part(n, l);
        if (!p) continue;
        const g = new THREE.Mesh(p, m.glass);
        g.renderOrder = 20;
        (n === 'dglass' ? d : q).add(g);
      }
      q.visible = false;
      group.add(q);
      return q;
    });
    group.traverse((x) => {
      x.layers.set(LAYER.NEAR);
      x.layers.enable(LAYER.MIRROR);
    });
    const far: THREE.Object3D[] = [];
    for (const [l, layers] of [[1, [1, 3]], [2, [2]]] as const) {
      const door = part('door', l);
      const q = [new THREE.Mesh(part('body', l), this.depth), ...wheels(l, this.depth)];
      shadow.add(...q);
      if (door) {
        const d = new THREE.Mesh(door, this.depth);
        hinge(shadow).add(d);
        q.push(d);
      }
      for (const x of q) {
        x.layers.disableAll();
        for (const n of layers) x.layers.enable(n);
        if (l === 2) far.push(x);
      }
    }
    // Hardly anything here ever moves, so nothing is worked out again unless it is told to.
    for (const g of [group, shadow]) {
      g.traverse((x) => {
        if (x !== g) x.updateMatrix();
        x.matrixAutoUpdate = false;
      });
      g.updateMatrixWorld(true);
    }
    const contact = this.contact(group, model, probe);
    this.e.scene.add(group, contact);
    this.e.shadows.scene.add(shadow);
    this.e.shadows.farDirty = true;
    const shell: Car['shell'] = (l, material) => ({ body: new THREE.Mesh(part('body', l), material), door: new THREE.Mesh(part('door', l), material) });
    const at = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 0 };
    const car: Own = {
      o, model, group, shadow, burnt: 0, lit: 0, tail: 0, back: 0, open: 0, simple: true, u: own, around: probe, depth: this.depth, shell, lods, hinges, plain, wheels: rolling, at, rolls: new Float64Array(12).fill(Number.NaN), far, moving: false, still: 0, doorAt: 0,
      mats: m, contact, state, lamp, probe, light: new Float32Array(CHANNELS * 6), lod: -1,
    };
    this.relight(car, 1);
    this.list.push(car);
    return car;
  }

  /** Sets the vehicle on its four wheels. */
  private stand(g: THREE.Group, o: Required<CarOptions>, meta: CarMeta): void {
    const c = Math.cos(o.yaw);
    const s = Math.sin(o.yaw);
    const at = (x: number, z: number): number => this.heightAt(o.x + x * c + z * s, o.z - x * s + z * c);
    const W = meta.wheel;
    const [fr, fl, rr, rl] = [at(W.x, W.front), at(-W.x, W.front), at(W.x, W.rear), at(-W.x, W.rear)] as const;
    const y = new THREE.Vector3((fl + rl - fr - rr) / (4 * W.x), 1, (fr + fl - rr - rl) / (2 * (W.rear - W.front))).normalize();
    const z = new THREE.Vector3(0, 0, 1).addScaledVector(y, -y.z).normalize();
    const x = new THREE.Vector3().crossVectors(y, z);
    g.matrixAutoUpdate = false;
    g.matrix.makeBasis(x, y, z).premultiply(new THREE.Matrix4().makeRotationY(o.yaw)).setPosition(o.x, (fr + fl + rr + rl) / 4, o.z);
    g.updateMatrixWorld(true);
  }

  /**
   * Takes over from the rules where the vehicles are, how far the springs are pressed in and how the wheels stand.
   * k: how much of the last step this picture shows, 0-1. Vehicles that stand cost nothing.
   */
  follow(list: readonly Drive[], k: number): void {
    for (const d of list) {
      const c = this.list[d.id] as Own | undefined;
      if (!c) continue;
      const p = poseAt(d, k, POSE);
      const { at, rolls } = c;
      if (Math.abs(p.x - at.x) + Math.abs(p.y - at.y) + Math.abs(p.z - at.z) + Math.abs(p.qx - at.qx) + Math.abs(p.qy - at.qy) + Math.abs(p.qz - at.qz) + Math.abs(p.qw - at.qw) > 2e-6) {
        const first = at.qw === 0 && at.qx === 0;
        Object.assign(at, p);
        this.put(c, first);
      }
      let turned = false;
      d.wheels.forEach((w, n) => {
        const up = lerp(w.was, w.up, k);
        const roll = lerp(w.angleWas, w.angle, k);
        if (up === rolls[n * 3] && roll === rolls[n * 3 + 1] && w.turn === rolls[n * 3 + 2]) return;
        rolls.set([up, roll, w.turn], n * 3);
        turned = true;
      });
      if (!turned) continue;
      const { z } = c.model.meta.wheel;
      for (const w of c.wheels) {
        const n = w.n * 3;
        w.mesh.position.y = z + rolls[n]!;
        w.mesh.rotation.set(w.base + (w.left ? rolls[n + 1]! : -rolls[n + 1]!), (w.left ? Math.PI : 0) + rolls[n + 2]!, 0);
        w.mesh.updateMatrix();
      }
    }
  }
  /** Puts a vehicle where its pose says, with its shadows, the dark ground below it and the axes for its dirt. */
  private put(c: Own, first: boolean): void {
    const { at, group, shadow } = c;
    group.matrix.compose(P.set(at.x, at.y, at.z), Q.set(at.qx, at.qy, at.qz, at.qw), ONE);
    group.matrixWorldNeedsUpdate = true;
    group.updateMatrixWorld();
    shadow.matrix.copy(group.matrix);
    shadow.matrixWorldNeedsUpdate = true;
    (c.u.uToCar!.value as THREE.Matrix4).copy(AXES).multiply(M.copy(group.matrixWorld).invert());
    this.lay(c.contact.geometry, c.model, group);
    c.still = 0;
    if (first || c.moving) return;
    c.moving = true;
    for (const x of c.far) x.layers.set(BEAM_LAYER);
    this.e.shadows.farDirty = true;
  }

  /** Lays the darkened ground below a vehicle over the terrain. */
  private lay(geo: THREE.BufferGeometry, model: Model, g: THREE.Object3D): void {
    const { size, at } = model.meta.ground;
    const p = geo.getAttribute('position') as THREE.BufferAttribute;
    for (let j = 0, k = 0; j <= NZ; j++)
      for (let i = 0; i <= NX; i++, k++) {
        const v = P.set((i / NX - 0.5) * size[0] + at[0], 0, (j / NZ - 0.5) * size[1] + at[1]).applyMatrix4(g.matrixWorld);
        p.setXYZ(k, v.x, this.heightAt(v.x, v.z) + 0.006, v.z);
      }
    p.needsUpdate = true;
    geo.computeBoundingSphere();
  }
  private contact(g: THREE.Group, model: Model, probe: THREE.Vector3[]): THREE.Mesh {
    const u = new Float32Array((NX + 1) * (NZ + 1) * 2);
    const idx: number[] = [];
    for (let j = 0, k = 0; j <= NZ; j++)
      for (let i = 0; i <= NX; i++, k++) {
        u.set([i / NX, j / NZ], k * 2);
        if (i < NX && j < NZ) idx.push(k, k + NX + 1, k + 1, k + 1, k + NX + 1, k + NX + 2);
      }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((NX + 1) * (NZ + 1) * 3), 3));
    geo.setAttribute('uv2', new THREE.BufferAttribute(u, 2));
    geo.setIndex(idx);
    this.lay(geo, model, g);
    const mat = this.e.mats.lit(CONTACT.vertex, CONTACT.fragment, { uGround: { value: model.ground }, uProbe: { value: probe } }, {
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, blending: THREE.CustomBlending,
      blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 10;
    mesh.layers.set(LAYER.NEAR);
    return mesh;
  }

  /** Light of the surroundings, from the baked points in the village. */
  private relight(c: Own, k: number): void {
    const p = c.group.matrixWorld.elements;
    const { city, mats } = this.e;
    // Two places above the vehicle, so that a wall right next to it does not decide alone.
    city.probe(p[12]!, p[13]! + 1.1, p[14]!, c.light);
    const b = SCRATCH;
    city.probe(p[12]!, p[13]! + 2.1, p[14]!, b);
    for (let i = 0; i < b.length; i++) c.light[i] = c.light[i]! * 0.5 + b[i]! * 0.5;
    probeTo(c.light, mats.shared.uKey!.value as THREE.Vector4, c.probe, k);
  }

  /** Before every picture: detail by distance, light, damage. */
  update(): void {
    const { camera, q } = this.e;
    this.frame++;
    // A telescopic view brings things closer.
    const half = Math.tan((camera.fov * Math.PI) / 360);
    const zoom = half / 0.637;
    const first = q.tier === 2 ? 0 : 1;
    // Real gaps between panels are drawn as long as they are about a pixel wide.
    const near = q.tier === 2 ? Math.min(12, (0.0056 * this.e.post.height) / (2 * half)) / zoom : 0;
    const mid = q.tier === 2 ? 34 : q.tier === 1 ? 18 : 10;
    const far = q.propsM * 1.5;
    this.list.forEach((x, i) => {
      const c = x as Own;
      const m = c.group.matrixWorld.elements;
      const d = Math.hypot(camera.position.x - m[12]!, camera.position.y - m[13]!, camera.position.z - m[14]!);
      const e = Math.max(0, d - 2.4) * zoom;
      const lod = e < near ? first : e < mid ? 1 : 2;
      if (lod !== c.lod) {
        c.lods.forEach((g, l) => (g.visible = l === lod));
        c.lod = lod;
      }
      c.group.visible = e < far;
      c.contact.visible = e < mid * 2;
      c.state.z = c.burnt;
      c.lamp.set(c.lit, c.tail, c.back);
      if (c.open !== c.doorAt) {
        c.doorAt = c.open;
        // Outwards is a turn to the right about the upward axis.
        for (const h of c.hinges) {
          h.rotation.y = -c.open;
          h.updateMatrix();
        }
      }
      for (const h of c.plain) h.visible = c.simple;
      // On its way the light changes all the time, softly, as one light of the village takes over from the other.
      if (c.moving ? (this.frame + i) % 3 === 0 : (this.frame + i) % 20 === 0) this.relight(c, c.moving ? 0.35 : 1);
      if (c.moving && ++c.still > 40) {
        c.moving = false;
        for (const h of c.far) h.layers.set(LAYER.FAR);
        this.e.shadows.farDirty = true;
      }
    });
  }
}
const SCRATCH = new Float32Array(CHANNELS * 6);
/** Parts of the darkened ground below a vehicle, across and along. */
const NX = 8;
const NZ = 14;
/** From the axes of the scene to those that the shapes are painted in: x right, y forward, z up. */
const AXES = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1);
const POSE: Pose = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 };
const P = new THREE.Vector3();
const Q = new THREE.Quaternion();
const M = new THREE.Matrix4();
const ONE = new THREE.Vector3(1, 1, 1);

/** Made up numbers that belong to nobody: they start with 00, which no real plate does. */
export function plateNumber(i: number): string {
  const a = ((i * 7919 + 4271) % 900) + 100;
  return `00-${a}-${String((i * 37 + 18) % 90 + 10)}`;
}
const plates = new Map<string, THREE.Texture>();
function plateTexture(text: string): THREE.Texture {
  const old = plates.get(text);
  if (old) return old;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 112;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, 512, 112);
  g.strokeStyle = '#fff';
  g.lineWidth = 5;
  g.strokeRect(6, 6, 500, 100);
  g.fillStyle = '#fff';
  g.font = '700 84px "IBM Plex Sans Hebrew", "Arial Narrow", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 256, 60, 460);
  const t = new THREE.CanvasTexture(c);
  t.flipY = false;
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 8;
  plates.set(text, t);
  return t;
}

/** Parts of the baked village that the vehicles here replace. */
export const OLD_VEHICLES = ['van_a', 'van_b', 'sedan_a', 'sedan_b', 'sedan_c', 'car'] as const;
