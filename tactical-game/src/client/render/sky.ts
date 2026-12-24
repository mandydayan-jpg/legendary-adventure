import * as THREE from 'three';
import { clamp, lerp } from '../../shared/math.ts';
import type { Weather } from '../../shared/sky.ts';
import { LIGHT_KEYS, sunDir, sunElevation } from '../../shared/sky.ts';
import type { Loader } from './assets.ts';
import { texture } from './assets.ts';
import type { Shared } from './materials.ts';
import info from './skies.json' with { type: 'json' };

type C3 = readonly [number, number, number];
/** Sun light by elevation in degrees: colour and strength in units of irradiance / pi. */
const SUN: readonly [number, C3, number][] = [
  [-1.5, [1, 0.3, 0.1], 0], [0.5, [1, 0.36, 0.12], 0.25], [3, [1, 0.5, 0.21], 0.8], [8, [1, 0.67, 0.38], 1.55], [15, [1, 0.79, 0.55], 2.15], [25, [1, 0.87, 0.68], 2.6], [40, [1, 0.92, 0.78], 2.95], [60, [1, 0.945, 0.83], 3.1],
];
/** Light of the open sky by elevation. */
const SKY: readonly [number, number][] = [[-14, 0.0055], [-8, 0.02], [-3, 0.1], [0, 0.17], [5, 0.31], [15, 0.47], [30, 0.6], [50, 0.7]];
/** Which photographed sky belongs to which elevation, per weather. */
const PICK: Readonly<Record<Weather, readonly [number, number][]>> = {
  CLEAR: [[-13, 7], [-5, 6], [4, 5], [17, 4], [33, 10], [52, 2]],
  DUST: [[-13, 7], [-5, 6], [4, 5], [16, 9]],
  RAIN: [[-13, 7], [-6, 8]],
};
const MOON_HOUR = 13.5;

function track(t: readonly [number, number][], x: number): number {
  if (x <= t[0]![0]) return t[0]![1];
  for (let i = 1; i < t.length; i++) if (x <= t[i]![0]) return lerp(t[i - 1]![1], t[i]![1], (x - t[i - 1]![0]) / (t[i]![0] - t[i - 1]![0]));
  return t[t.length - 1]![1];
}

export interface LightState {
  /** Direction to the light that throws shadows: the sun, or the moon at night. */
  dir: THREE.Vector3;
  elevation: number;
  night: number;
  /** Brightness of a white wall in the open, used as a first guess for the exposure. */
  level: number;
  moon: boolean;
}

/** Moving sun, moon, weather and the photographed sky behind them. */
export class Sky {
  readonly mesh: THREE.Mesh;
  readonly state: LightState = { dir: new THREE.Vector3(0, 1, 0), elevation: 45, night: 0, level: 1, moon: false };
  private readonly textures: (THREE.Texture | null)[] = info.map(() => null);
  private readonly pending = new Set<number>();
  private readonly u: Record<string, THREE.IUniform>;
  /** 1 = the sun disc is drawn, 0 while the reflections are rendered. */
  readonly disc: THREE.IUniform = { value: 1 };

  private readonly shared: Shared;
  private readonly loader: Loader;
  private readonly renderer: THREE.WebGLRenderer;
  constructor(shared: Shared, loader: Loader, renderer: THREE.WebGLRenderer) {
    this.shared = shared;
    this.loader = loader;
    this.renderer = renderer;
    this.u = {
      uSunDir: shared.uSunDir!, uFogCol: shared.uFogCol!, uFogSun: shared.uFogSun!, uFogP: shared.uFogP!,
      uA: { value: null }, uB: { value: null }, uMix: { value: 0 }, uTurn: { value: new THREE.Vector2() }, uGain: { value: new THREE.Vector3(1, 1, 1) }, uDisc: { value: new THREE.Vector4() }, uDiscOn: this.disc,
    };
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        uniforms: this.u,
        depthWrite: false,
        vertexShader: /* glsl */ `
out vec3 vD;
void main() {
  vec4 v = inverse(projectionMatrix) * vec4(position.xy, 1., 1.);
  vD = transpose(mat3(viewMatrix)) * (v.xyz / v.w);
  gl_Position = vec4(position.xy, 1., 1.);
}`,
        fragmentShader: /* glsl */ `
precision highp float;
uniform sampler2D uA, uB;
uniform float uMix;
uniform vec2 uTurn;
uniform vec3 uGain, uSunDir, uFogCol, uFogSun;
uniform vec4 uDisc, uFogP;
uniform float uDiscOn;
in vec3 vD;
out vec4 oColor;
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
vec3 pano(sampler2D t, float az, float el, float turn, vec2 j) {
  vec2 uv = vec2(fract(az + turn), clamp(1. - el, .002, .998)) + j;
  vec3 c = textureLod(t, uv, 0.).rgb;
  return pow(c, vec3(2.4)) * 8.;
}
void main() {
  vec3 d = normalize(vD);
  float az = atan(d.x, -d.z) / 6.2831853;
  float el = asin(clamp(d.y, -1., 1.)) / 1.5707963;
  vec2 j = (vec2(ign(gl_FragCoord.xy), ign(gl_FragCoord.yx + 37.)) - .5) * vec2(1.6 / 2048., 1.6 / 512.);
  vec3 c = mix(pano(uA, az, el, uTurn.x, j), pano(uB, az, el, uTurn.y, j), uMix) * uGain;
  float g = pow(max(dot(d, uSunDir), 0.), 6.);
  float haze = exp(-max(el, 0.) * 90. / 3.6) * .9;
  c = mix(c, mix(uFogCol, uFogSun, g), clamp(haze, 0., 1.));
  float s = dot(d, uSunDir);
  // The disc stays out of the reflections, the sun is reflected by its own light.
  c += uDisc.rgb * uDiscOn * (smoothstep(uDisc.w, uDisc.w + .00003, s) + .0045 * pow(max(s, 0.), 900.));
  oColor = vec4(c, 1.);
}`,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 100;
  }

  private want(i: number): THREE.Texture | null {
    const t = this.textures[i]!;
    if (!t && !this.pending.has(i)) {
      this.pending.add(i);
      this.loader
        .image(`sky_${i}.avif`)
        .then((img) => {
          const x = texture(this.renderer, img, { mips: false });
          x.wrapS = THREE.RepeatWrapping;
          x.needsUpdate = true;
          this.textures[i] = x;
        })
        .catch(() => this.pending.delete(i));
    }
    return t;
  }

  async preload(hour: number, weather: Weather): Promise<void> {
    const [a, b] = this.pick(sunElevation(hour), weather);
    for (const i of [a, b]) this.want(i);
    for (let k = 0; k < 200 && !(this.textures[a] && this.textures[b]); k++) await new Promise((r) => setTimeout(r, 50));
  }

  private pick(e: number, w: Weather): [number, number, number] {
    const p = PICK[w];
    if (e <= p[0]![0]) return [p[0]![1], p[0]![1], 0];
    for (let i = 1; i < p.length; i++) if (e <= p[i]![0]) return [p[i - 1]![1], p[i]![1], (e - p[i - 1]![0]) / (p[i]![0] - p[i - 1]![0])];
    const l = p[p.length - 1]![1];
    return [l, l, 0];
  }

  /** hour: 0-24, wet: 0-1 share of wet ground, rain: 0-1 falling now. */
  update(hour: number, weather: Weather, wet: number, rain: number, time: number): void {
    const s = this.shared;
    const st = this.state;
    const e = sunElevation(hour);
    const moon = e < -1.5;
    const lit = moon ? MOON_HOUR : hour;
    const d = sunDir(lit);
    st.dir.set(d[0], Math.max(d[1], 0.03), d[2]).normalize();
    st.elevation = e;
    st.night = clamp((2 - e) / 10, 0, 1);
    st.moon = moon;
    (s.uSunDir!.value as THREE.Vector3).copy(st.dir);

    // Direct light.
    let k = 0;
    while (k < SUN.length - 2 && e > SUN[k + 1]![0]) k++;
    const [e0, c0, i0] = SUN[k]!;
    const [e1, c1, i1] = SUN[k + 1]!;
    const f = clamp((e - e0) / (e1 - e0), 0, 1);
    let power = lerp(i0, i1, f);
    const sc: [number, number, number] = [lerp(c0[0], c1[0], f), lerp(c0[1], c1[1], f), lerp(c0[2], c1[2], f)];
    if (moon) {
      power = 0.052 * clamp((-2 - e) / 6, 0, 1);
      sc[0] = 0.62;
      sc[1] = 0.78;
      sc[2] = 1;
    }
    let sky = track(SKY, e);
    let tint: C3 = [1, 1, 1];
    if (weather === 'DUST') {
      power *= 0.5;
      sc[1] *= 0.9;
      sc[2] *= 0.72;
      sky *= 1.12;
      tint = [1.1, 0.97, 0.76];
    } else if (weather === 'RAIN') {
      power *= 0.05;
      sky *= 0.72;
      tint = [0.98, 1, 1.03];
    }
    const sun = s.uSunCol!.value as THREE.Vector3;
    sun.set(sc[0] * power, sc[1] * power, sc[2] * power);

    // Sky photographs, turned so that their bright side is where the sun stands.
    const [a, b, m] = this.pick(e, weather);
    const ta = this.want(a) ?? this.textures.find((t) => t) ?? null;
    const tb = this.want(b) ?? ta;
    this.u.uA!.value = ta;
    this.u.uB!.value = tb;
    this.u.uMix!.value = m;
    const az = Math.atan2(d[0], -d[2]) / (Math.PI * 2);
    (this.u.uTurn!.value as THREE.Vector2).set(info[a]!.sunU - az + 1, info[b]!.sunU - az + 1);
    const mixv = (key: 'irr' | 'horizon'): C3 => [0, 1, 2].map((i) => lerp(info[a]![key][i]!, info[b]![key][i]!, m) * tint[i]!) as unknown as C3;
    const nightBlue: C3 = [0.62, 0.8, 1.25];
    const nb = st.night;
    const irr = mixv('irr').map((v, i) => lerp(v, nightBlue[i]!, nb * 0.8) * sky) as unknown as C3;
    const hor = mixv('horizon');
    (this.u.uGain!.value as THREE.Vector3).set(sky * lerp(tint[0], 0.6, nb), sky * lerp(tint[1], 0.75, nb), sky * lerp(tint[2], 1.1, nb));
    const lum = (c: C3): number => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
    // Dusty air: the horizon is lit by the sun as well as by the sky.
    const dusty: C3 = weather === 'RAIN' ? [0.92, 0.97, 1.04] : [1.12, 0.99, 0.78];
    const fl = (sky * 0.92 + lum([sun.x, sun.y, sun.z]) * 0.075) * (weather === 'RAIN' ? 0.85 : 1);
    const fog = [0, 1, 2].map((i) => lerp(hor[i]! / lum(hor), dusty[i]!, weather === 'DUST' ? 0.85 : 0.5) * lerp(1, nightBlue[i]!, nb) * fl) as unknown as C3;
    (s.uFogCol!.value as THREE.Vector3).set(...fog);
    (s.uFogSun!.value as THREE.Vector3).set(fog[0] + sun.x * 0.3, fog[1] + sun.y * 0.27, fog[2] + sun.z * 0.24);
    const fp = s.uFogP!.value as THREE.Vector4;
    if (weather === 'DUST') fp.set(0.0062, 0.055, 0.97, 0.0085);
    else if (weather === 'RAIN') fp.set(0.0042, 0.06, 0.94, 0.004);
    else fp.set(0.00085, 0.075, 0.9, 0.0019);
    (s.uSkyZen!.value as THREE.Vector3).set(...irr);
    const hs = 1.12;
    (s.uSkyHor!.value as THREE.Vector3).set(...(irr.map((v, i) => lerp(v, (fog[i]! / lum(fog)) * sky, 0.6) * hs) as unknown as [number, number, number]));

    // Light thrown back by streets and walls, from the baked sets on both sides of the hour.
    const key = s.uKey!.value as THREE.Vector4;
    key.set(0, 0, 0, 0);
    let q = 0;
    while (q < LIGHT_KEYS.length - 2 && lit > LIGHT_KEYS[q + 1]!) q++;
    const w = clamp((lit - LIGHT_KEYS[q]!) / (LIGHT_KEYS[q + 1]! - LIGHT_KEYS[q]!), 0, 1);
    key.setComponent(q, 1 - w);
    key.setComponent(q + 1, w);
    (s.uBounceCol!.value as THREE.Vector3).set(sun.x * 1.5, sun.y * 1.3, sun.z * 1.06);
    const lamp = clamp((3.5 - e) / 3, 0, 1);
    (s.uLampCol!.value as THREE.Vector3).set(1.0, 0.68, 0.36).multiplyScalar(lamp * 1.5);
    (this.u.uDisc!.value as THREE.Vector4).set(sun.x * (moon ? 30 : 70), sun.y * (moon ? 30 : 70), sun.z * (moon ? 30 : 70), weather === 'RAIN' ? 2 : moon ? 0.99996 : 0.99993);
    (s.uAir!.value as THREE.Vector4).set(wet, rain, weather === 'DUST' ? 1 : 0, time);
    // Shadow edges: sharp under a high clear sun, wide when it is low or behind dust.
    (s.uShT!.value as THREE.Vector4).w = moon ? 0.03 : weather === 'DUST' ? 0.16 : lerp(0.055, 0.016, clamp(e / 45, 0, 1));
    st.level = sky + lum([sun.x, sun.y, sun.z]) * 0.45;
  }
}
