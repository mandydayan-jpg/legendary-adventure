import * as THREE from 'three';
import type { Materials } from './materials.ts';

/** One soft puff of smoke, dust, steam or fire. */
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
  color: readonly [number, number, number];
  a: number;
  /** Seconds until it is fully there. */
  fadeIn?: number;
  /** Slowing down per second, and speed upwards it drifts to. */
  drag?: number;
  rise?: number;
  /** Glow at the start, 1 = the hottest part of a fireball. */
  heat?: number;
  /** Seconds until the glow is gone. */
  cool?: number;
  spin?: number;
  /** Seconds to wait before it appears. */
  delay?: number;
  /** Ambient light where it is: sky, bounced sun, lamps. */
  light: readonly [number, number, number];
}
interface Live extends Required<Omit<Puff, 'light' | 'color'>> {
  t: number;
  rot: number;
  seed: number;
  color: readonly [number, number, number];
  light: readonly [number, number, number];
  key: number;
}

const VERTEX = /* glsl */ `
in vec4 aPos;    // middle, radius
in vec4 aCol;    // colour, how much it hides
in vec4 aMisc;   // turn, seed, glow, age 0-1
in vec3 aLit;
out vec2 vQ;
out vec4 vCol;
out vec4 vMisc;
out vec3 vTop;
out vec3 vSide;
out vec3 vSun;
out vec3 vL;     // sun in the space of the picture of this puff
out vec3 vP;
out float vZ;
float lit1(sampler2DShadow s, vec3 p) { return texture(s, vec3(p.xy, p.z - .0006)); }
void main() {
  vec3 X = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 Y = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 Z = normalize(cameraPosition - aPos.xyz + vec3(0., 1e-4, 0.));
  X = normalize(X - Z * dot(X, Z));
  Y = cross(Z, X);
  float c = cos(aMisc.x), s = sin(aMisc.x);
  vec3 A = X * c + Y * s, B = Y * c - X * s;
  vQ = position.xy;
  vP = aPos.xyz + (A * position.x + B * position.y) * aPos.w;
  vCol = aCol;
  vMisc = aMisc;
  vec4 v = viewMatrix * vec4(vP, 1.);
  vZ = -v.z;
  gl_Position = projectionMatrix * v;
  vTop = uSkyZen * aLit.x + uBounceCol * aLit.y * .4 + uLampCol * aLit.z;
  vSide = mix(uSkyHor, uSkyZen, .3) * aLit.x * .75 + uBounceCol * aLit.y + uLampCol * aLit.z * .8;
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
  for (int i = 0; i < NPL; i++) {
    float r = uPL[i].w;
    vec3 L = uPL[i].xyz - aPos.xyz;
    float d = dot(L, L);
    if (r > 0. && d < r * r) vSide += uPC[i] * (1. - d / (r * r)) / (d + .5) * .5;
  }
  vL = vec3(dot(uSunDir, A), dot(uSunDir, B), dot(uSunDir, Z));
}`;

const FRAGMENT = /* glsl */ `
uniform sampler2D uDepth;
uniform sampler2D uNoise;
uniform vec4 uClip;      // 1 / size of this picture, near, far
in vec2 vQ;
in vec4 vCol;
in vec4 vMisc;
in vec3 vTop;
in vec3 vSide;
in vec3 vSun;
in vec3 vL;
in vec3 vP;
in float vZ;
out vec4 o;
void main() {
  float r2 = dot(vQ, vQ);
  if (r2 >= 1.) discard;
  float seed = vMisc.y, age = vMisc.w;
  float ball = sqrt(1. - r2);
  vec4 n0 = texture(uNoise, vQ * .16 + seed * vec2(7.3, 3.1) + age * .05);
  vec4 n1 = texture(uNoise, vQ * .47 - seed * vec2(2.7, 5.9) - age * .11);
  float n = n0.r * .6 + n1.g * .4;
  // Torn at the rim, more so as it grows old.
  float body = ball * 1.25 + (n - .5) * (1.5 + .9 * age) - .22 - .28 * age;
  float a = smoothstep(0., .75, body) * vCol.a;
  // Soft where it meets walls and the ground. The weapon in front of the eye does not count.
  float d = texture(uDepth, gl_FragCoord.xy * uClip.xy).r;
  if (d > .0405 && d < 1.) {
    float z = uClip.z * uClip.w / (uClip.w - d * (uClip.w - uClip.z));
    a *= clamp((z - vZ) / .55 + .18, 0., 1.);
  }
  a *= smoothstep(.12, .9, vZ);
  if (a < .002 && vMisc.z <= 0.) discard;
  vec3 N = normalize(vec3(vQ + (n1.rb - .5) * 1.1, ball + .3));
  float up = dot(N, vec3(0., 1., 0.)) * .5 + .5;
  float wrap = clamp(dot(N, vL) * .55 + .45, 0., 1.);
  float thin = 1. - smoothstep(.1, .9, body);
  vec3 V = normalize(vP - cameraPosition);
  float glare = pow(max(dot(V, uSunDir), 0.), 7.) * thin * 1.5;
  vec3 c = vCol.rgb * (mix(vSide, vTop, up) + vSun * (wrap * wrap * (.35 + .65 * n) * .8 + glare));
  vec4 f = airAt(vP);
  c = mix(c, f.rgb, f.a);
  // Fire: white in the thick middle, orange, then red at the rim.
  float h = vMisc.z * clamp(body * 1.15 + (n - .5) * .5, 0., 1.);
  vec3 glow = (vec3(1., .27, .035) * h * h * 16. + vec3(1., .72, .36) * h * h * h * h * 46.) * smoothstep(0., .25, body);
  o = vec4(min(c * a + glow, vec3(60.)), 1. - a);
}`;

/** Smoke, dust and fire. Drawn at a lower resolution after the solid world and laid over it, see Post.air. */
export class Air {
  readonly scene = new THREE.Scene();
  readonly material: THREE.ShaderMaterial;
  readonly capacity: number;
  private readonly live: Live[] = [];
  private readonly mesh: THREE.Mesh;
  private readonly geo = new THREE.InstancedBufferGeometry();
  private readonly pos: THREE.InstancedBufferAttribute;
  private readonly col: THREE.InstancedBufferAttribute;
  private readonly misc: THREE.InstancedBufferAttribute;
  private readonly lit: THREE.InstancedBufferAttribute;
  private n = 0;

  constructor(mats: Materials, capacity: number) {
    this.capacity = capacity;
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    const at = (name: string, size: number): THREE.InstancedBufferAttribute => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(capacity * size), size);
      a.setUsage(THREE.DynamicDrawUsage);
      this.geo.setAttribute(name, a);
      return a;
    };
    this.pos = at('aPos', 4);
    this.col = at('aCol', 4);
    this.misc = at('aMisc', 4);
    this.lit = at('aLit', 3);
    this.material = mats.lit(VERTEX, FRAGMENT, { uDepth: { value: null }, uClip: { value: new THREE.Vector4() } }, {
      transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.SrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.SrcAlphaFactor,
    });
    this.mesh = new THREE.Mesh(this.geo, this.material);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  get count(): number {
    return this.n;
  }
  get alive(): number {
    return this.live.length;
  }

  add(p: Puff): void {
    if (this.live.length >= this.capacity) {
      // The one closest to its end makes room.
      let k = 0;
      for (let i = 1; i < this.live.length; i++) if (this.live[i]!.t / this.live[i]!.life > this.live[k]!.t / this.live[k]!.life) k = i;
      this.live.splice(k, 1);
    }
    const s = Math.random();
    this.live.push({ vx: 0, vy: 0, vz: 0, fadeIn: 0.05, drag: 1.5, rise: 0, heat: 0, cool: 0.3, spin: (s - 0.5) * 0.7, delay: 0, ...p, t: 0, rot: s * 6.283, seed: Math.random(), key: 0 });
  }
  clear(): void {
    this.live.length = 0;
    this.n = 0;
  }

  update(dt: number, eye: THREE.Vector3, look: THREE.Vector3, wind: readonly [number, number]): void {
    const { live } = this;
    for (let i = live.length - 1; i >= 0; i--) {
      const p = live[i]!;
      if (p.delay > 0) {
        p.delay -= dt;
        p.key = -1;
        continue;
      }
      p.t += dt;
      if (p.t >= p.life) {
        live.splice(i, 1);
        continue;
      }
      const k = Math.exp(-p.drag * dt);
      p.vx = wind[0] + (p.vx - wind[0]) * k;
      p.vy = p.rise + (p.vy - p.rise) * k;
      p.vz = wind[1] + (p.vz - wind[1]) * k;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.rot += p.spin * dt;
      p.key = (p.x - eye.x) * look.x + (p.y - eye.y) * look.y + (p.z - eye.z) * look.z;
    }
    // Far ones first.
    const order = live.filter((p) => p.key > -0.5 * p.r1 - 0.2 && p.delay <= 0).sort((a, b) => b.key - a.key);
    this.n = order.length;
    const [P, C, M, L] = [this.pos.array, this.col.array, this.misc.array, this.lit.array];
    order.forEach((p, i) => {
      const k = p.t / p.life;
      const grow = 1 - (1 - k) ** 2.4;
      const out = k > 0.45 ? 1 - (k - 0.45) / 0.55 : 1;
      P[i * 4] = p.x;
      P[i * 4 + 1] = p.y;
      P[i * 4 + 2] = p.z;
      P[i * 4 + 3] = p.r0 + (p.r1 - p.r0) * grow;
      C[i * 4] = p.color[0];
      C[i * 4 + 1] = p.color[1];
      C[i * 4 + 2] = p.color[2];
      C[i * 4 + 3] = p.a * Math.min(1, p.t / Math.max(1e-3, p.fadeIn)) * out * (2 - out);
      M[i * 4] = p.rot;
      M[i * 4 + 1] = p.seed;
      M[i * 4 + 2] = p.heat * Math.max(0, 1 - p.t / p.cool);
      M[i * 4 + 3] = k;
      L[i * 3] = p.light[0];
      L[i * 3 + 1] = p.light[1];
      L[i * 3 + 2] = p.light[2];
    });
    for (const a of [this.pos, this.col, this.misc, this.lit]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.n * a.itemSize);
      a.needsUpdate = true;
    }
    this.geo.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
  }
}
