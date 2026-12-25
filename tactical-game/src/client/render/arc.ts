import * as THREE from 'three';
import type { Flight } from '../../shared/game.ts';
import type { Engine } from './engine.ts';
import { LAYER } from './engine.ts';

/** Colour by what the blast would do to the thrower: nothing, a wound, death. */
const TONE = [new THREE.Color(0.93, 0.89, 0.78), new THREE.Color(1, 0.55, 0.12), new THREE.Color(1, 0.16, 0.08)] as const;

/** Everything here keeps its brightness on the screen by day and by night, like the mark in a sight. Same formula as in post.ts. */
const SHOWN = /* glsl */ `
uniform sampler2D uMeter;
uniform float uNight;
uniform vec4 uTone;      // colour, strength
uniform float uFaint;    // 1 = the pass that shines through walls
vec4 shown(float a, float k) {
  vec2 ev = exp(texelFetch(uMeter, ivec2(0), 0).rg);
  float ex = clamp(min(.17 / ev.x, .92 / ev.y), .1, mix(1.9, 9., uNight));
  ex = mix(ex, pow(ex, .62), uNight);
  return vec4(uTone.rgb * k * .8 / ex, a * uTone.a * mix(1., .2, uFaint));
}
`;
/** The faint pass lies directly behind the depth of the weapon: over the world, never over the hands. */
const DEPTH = /* glsl */ `
uniform vec4 uPic;       // size of the picture in pixels, pixels per tangent, seconds
uniform float uFaint;
vec4 through(vec4 p) { return uFaint > .5 ? vec4(p.xy, (.0406 * 2. - 1.) * p.w, p.w) : p; }
`;

const LINE_VERTEX = /* glsl */ `
in vec3 aGo;      // direction of the way here
in vec3 aWay;     // side of the ribbon, metres since the hand, 1 = after the first touch
${DEPTH}
out vec3 vWay;
out float vWide;
void main() {
  vec4 p = projectionMatrix * viewMatrix * vec4(position, 1.);
  vec4 t = projectionMatrix * viewMatrix * vec4(aGo, 0.);
  vec2 d = (t.xy * p.w - p.xy * t.w) * uPic.xy;
  float l = length(d);
  d = l > 1e-6 ? d / l : vec2(1., 0.);
  // 14 mm wide where it is close, never thinner than a line that can be seen. One more pixel on each side for a soft edge.
  vWide = clamp(.007 * uPic.z / max(p.w, .05), 1.05, 4.5) * uPic.y / 800. + 1.;
  p.xy += vec2(-d.y, d.x) * aWay.x * vWide * 2. / uPic.xy * p.w;
  vWay = aWay;
  gl_Position = through(p);
}`;
const LINE_FRAGMENT = /* glsl */ `
${SHOWN}
uniform vec4 uPic;
in vec3 vWay;
in float vWide;
out vec4 o;
void main() {
  float a = clamp((1. - abs(vWay.x)) * vWide * .8, 0., 1.);
  // Dashes that look equally long near and far, and run slowly towards the target.
  float s = log(vWay.y + 1.6) * 8.5, w = fwidth(s);
  float f = abs(fract(s - uPic.w * 1.4) - .5) * 2.;
  a *= mix(smoothstep(.36 - w, .36 + w, f), .64, clamp(w * 1.6 - .5, 0., 1.));
  a *= smoothstep(.45, 1.7, vWay.y) * mix(.85, .38, step(.5, vWay.z));
  if (a < .004) discard;
  o = shown(a, 1.);
}`;

const RING_VERTEX = /* glsl */ `
${DEPTH}
out vec2 vQ;
void main() {
  vQ = position.xy;
  gl_Position = through(projectionMatrix * modelViewMatrix * vec4(position, 1.));
}`;
/** Lies on the surface: a ring with four gaps, a dot, and a trace of fill. */
const RING_FRAGMENT = /* glsl */ `
${SHOWN}
uniform vec4 uPic;
in vec2 vQ;
out vec4 o;
void main() {
  float r = length(vQ);
  if (r > 1.) discard;
  float w = max(fwidth(r), 1e-4);
  float t = uPic.w * .7, c = cos(t), s = sin(t);
  vec2 q = mat2(c, s, -s, c) * vQ;
  float gap = min(abs(q.x), abs(q.y));
  float ring = smoothstep(w * 1.4, 0., abs(r - .8) - .035) * smoothstep(.1, .1 + w * 1.5, gap);
  float tick = smoothstep(w * 1.4, 0., gap - .02) * smoothstep(.6, .6 + w, r) * smoothstep(1., 1. - w * 1.5, r);
  float dot_ = smoothstep(w * 1.4, 0., r - .07);
  float fill = .13 * smoothstep(.8, .72, r) * (.45 + .55 * r);
  o = shown(clamp(max(max(ring, tick), dot_) + fill, 0., 1.), 1.);
}`;

const PIN_VERTEX = /* glsl */ `
uniform vec3 uAt;
${DEPTH}
out vec2 vQ;
void main() {
  vec4 p = projectionMatrix * viewMatrix * vec4(uAt, 1.);
  float k = uPic.y / 800.;
  vQ = vec2(position.x * 11., 2. + (position.y * .5 + .5) * 46.);
  p.xy += vQ * k * 2. / uPic.xy * p.w;
  gl_Position = through(p);
}`;
/** Stands upright over the place, always the same size: from a distance a ring on the ground is only a line. */
const PIN_FRAGMENT = /* glsl */ `
${SHOWN}
uniform vec4 uPic;
in vec2 vQ;
out vec4 o;
void main() {
  float w = fwidth(vQ.x);
  float y = vQ.y - 3. * sin(uPic.w * 5.) * .5;
  float stem = smoothstep(w, 0., abs(vQ.x) - .7) * smoothstep(3., 10., vQ.y) * smoothstep(27., 25., vQ.y) * .75;
  float d = abs(y - 31. - abs(vQ.x)) * .7071;
  float mark = smoothstep(w, 0., d - 1.5) * smoothstep(8.2, 7.2, abs(vQ.x));
  float under = smoothstep(4.5, 0., d - 1.5) * smoothstep(9.8, 7.4, abs(vQ.x)) * .3;
  float a = max(max(stem, mark), under);
  if (a < .004) discard;
  o = shown(a, max(stem, mark) / a);
}`;

/** The way of a grenade in the hand or of a round in the launcher, and the place where it comes down, drawn into the world. */
export class Arc {
  readonly group = new THREE.Group();
  private readonly e: Engine;
  private readonly tone = new THREE.Vector4(1, 1, 1, 0);
  private readonly pic = new THREE.Vector4();
  private readonly at = new THREE.Vector3();
  private readonly end = new THREE.Vector3();
  private readonly line: { geo: THREE.BufferGeometry; pos: THREE.BufferAttribute; go: THREE.BufferAttribute; way: THREE.BufferAttribute };
  private readonly parts: Record<'line' | 'ring' | 'pin' | 'last', THREE.Mesh[]>;

  constructor(e: Engine, most: number) {
    this.e = e;
    const u = { uMeter: { value: null as THREE.Texture | null }, uNight: { value: 0 }, uTone: { value: this.tone }, uPic: { value: this.pic } };
    this.uniforms = u;
    const geo = new THREE.BufferGeometry();
    const row = (name: string): THREE.BufferAttribute => {
      const a = new THREE.BufferAttribute(new Float32Array(most * 2 * 3), 3);
      a.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute(name, a);
      return a;
    };
    this.line = { geo, pos: row('position'), go: row('aGo'), way: row('aWay') };
    const index = new Uint16Array((most - 1) * 6);
    for (let i = 0; i < most - 1; i++) index.set([i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3], i * 6);
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    const flat = new THREE.PlaneGeometry(2, 2);
    // The colour is laid over the picture, its alpha belongs to the sights and stays as it is.
    const over = { transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor } as const;
    const twice = (g: THREE.BufferGeometry, vertexShader: string, fragmentShader: string, own: Record<string, THREE.IUniform> = {}, more: THREE.ShaderMaterialParameters = {}): THREE.Mesh[] =>
      [1, 0].map((faint) => {
        const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader, fragmentShader, uniforms: { ...u, ...own, uFaint: { value: faint } }, ...over, ...more }));
        m.frustumCulled = false;
        m.renderOrder = 200 + (faint ? 0 : 1);
        m.layers.set(LAYER.NEAR);
        this.group.add(m);
        return m;
      });
    const lift = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 };
    this.parts = {
      line: twice(geo, LINE_VERTEX, LINE_FRAGMENT), ring: twice(flat, RING_VERTEX, RING_FRAGMENT, {}, lift), pin: twice(flat, PIN_VERTEX, PIN_FRAGMENT, { uAt: { value: this.at } }), last: twice(flat, RING_VERTEX, RING_FRAGMENT, {}, lift),
    };
    this.group.visible = false;
    e.scene.add(this.group);
  }
  private readonly uniforms: { uMeter: { value: THREE.Texture | null }; uNight: { value: number } };

  /** f: what would happen now, null = there is nothing to show. strength: 0-1, how much of it is visible. */
  show(f: Flight | null, strength: number): void {
    this.group.visible = f !== null && strength > 0.01;
    if (!f || !this.group.visible) return;
    const { e, line, parts, at, end, tone, pic } = this;
    const { camera, post } = e;
    this.uniforms.uMeter.value = post.meter;
    this.uniforms.uNight.value = e.sky.state.night;
    const c = TONE[f.danger];
    tone.set(c.r, c.g, c.b, strength);
    pic.set(post.width, post.height, (post.height * 0.5) / Math.tan((camera.fov * Math.PI) / 360), e.time);
    // The ribbon.
    const { path, n } = f;
    const [p, go, way] = [line.pos.array, line.go.array, line.way.array];
    let far = 0;
    for (let i = 0; i < n; i++) {
      const [x, y, z] = [path[i * 3]!, path[i * 3 + 1]!, path[i * 3 + 2]!];
      const a = Math.max(0, i - 1) * 3;
      const b = Math.min(n - 1, i + 1) * 3;
      const [dx, dy, dz] = [path[b]! - path[a]!, path[b + 1]! - path[a + 1]!, path[b + 2]! - path[a + 2]!];
      const l = Math.hypot(dx, dy, dz) || 1;
      if (i) far += Math.hypot(x - path[i * 3 - 3]!, y - path[i * 3 - 2]!, z - path[i * 3 - 1]!);
      for (let s = 0; s < 2; s++) {
        const o = (i * 2 + s) * 3;
        p[o] = x;
        p[o + 1] = y;
        p[o + 2] = z;
        go[o] = dx / l;
        go[o + 1] = dy / l;
        go[o + 2] = dz / l;
        way[o] = s * 2 - 1;
        way[o + 1] = far;
        way[o + 2] = f.hit && i > f.hit.n ? 1 : 0;
      }
    }
    line.geo.setDrawRange(0, Math.max(0, n - 1) * 6);
    for (const a of [line.pos, line.go, line.way]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * 6);
      a.needsUpdate = true;
    }
    // The first surface it touches, or the place in the air where it opens.
    const h = f.hit;
    end.set(f.end.x, f.end.y, f.end.z);
    if (h) at.set(h.x + h.nx * 0.02, h.y + h.ny * 0.02, h.z + h.nz * 0.02);
    else at.copy(end);
    const size = Math.min(0.95, Math.max(0.3, 0.26 + camera.position.distanceTo(at) * 0.013));
    for (const m of parts.ring) {
      m.visible = h !== null;
      if (h) lay(m, at, N.set(h.nx, h.ny, h.nz), size);
    }
    // A grenade that rolls on goes off somewhere else.
    const on = h !== null && end.distanceTo(at) > 0.9;
    for (const m of parts.last) {
      m.visible = on;
      if (on) lay(m, end, UP, size * 0.45);
    }
  }
  /** Draws everything once without anything being seen, so that the programs exist. */
  prime(on: boolean): void {
    this.tone.w = 0;
    this.group.visible = on;
    this.uniforms.uMeter.value = this.e.post.meter;
    this.line.geo.setDrawRange(0, 6);
    for (const m of [...this.parts.ring, ...this.parts.last]) m.visible = true;
  }
}
const UP = new THREE.Vector3(0, 1, 0);
const N = new THREE.Vector3();
const FRONT = new THREE.Vector3(0, 0, 1);
function lay(m: THREE.Mesh, at: THREE.Vector3, n: THREE.Vector3, size: number): void {
  m.position.copy(at);
  m.quaternion.setFromUnitVectors(FRONT, n);
  m.scale.setScalar(size);
}
