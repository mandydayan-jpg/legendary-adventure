import * as THREE from 'three';
import type { SightId, WeaponId } from '../../shared/arsenal.ts';
import { holdover, SIGHTS } from '../../shared/arsenal.ts';
import type { OpticMeta } from './armoury.ts';
import type { Engine } from './engine.ts';
import type { ViewUniforms } from './materials.ts';
import type { ViewModel } from './viewmodel.ts';

const MOA = Math.PI / 10800;
const RAD = Math.PI / 180;
/** Width of the magnified picture as the eye sees it, half of it in degrees. Real field of view: 7 degrees at 4x. */
const SCOPE_FIELD = 7;
/** Distances with a mark in the scope. */
const MARKS = [200, 300, 400, 500, 600] as const;
const KIND: Partial<Record<SightId, number>> = { M5: 1, MEPRO_MOR: 1, ROMEO: 2, AIMPOINT: 1, EOTECH: 3, TRIJICON: 4 };
/** Tint of the coated front glass and how much light it lets through. */
const GLASS: Partial<Record<SightId, readonly [number, number, number, number]>> = {
  M5: [0.97, 0.99, 1, 0.97], MEPRO_MOR: [0.95, 0.98, 1, 0.95], ROMEO: [0.97, 0.99, 1, 0.965], AIMPOINT: [0.95, 0.985, 1, 0.95], EOTECH: [0.99, 0.99, 0.98, 0.97], TRIJICON: [0.985, 0.99, 0.975, 0.95],
};

/**
 * The glass of a sight. The mark is not painted on the glass, it hangs at infinity: its place follows from the direction in which the eye looks
 * through the window, so it stays on the target when the head moves and disappears behind the edge of the window.
 */
export class Lens {
  readonly mesh: THREE.Mesh;
  /** Vertical angle of view of the world camera that gives the right magnification, degrees. */
  scopeFov = 13;
  private readonly mat: THREE.ShaderMaterial;
  private readonly eyeAt = new THREE.Vector3();
  private readonly inv = new THREE.Matrix4();
  private readonly o: OpticMeta;
  private readonly e: Engine;
  private readonly u: ViewUniforms;
  private readonly at: THREE.Vector3;
  private readonly scope: boolean;
  constructor(e: Engine, sight: SightId, weapon: WeaponId, o: OpticMeta, rail: THREE.Vector3, u: ViewUniforms) {
    this.o = o;
    this.e = e;
    this.u = u;
    const s = SIGHTS[sight];
    this.scope = s.magnification > 1;
    this.at = new THREE.Vector3(rail.x, rail.y, rail.z - o.y);
    const marks = MARKS.map((m) => holdover(weapon, m));
    const g = new THREE.PlaneGeometry(o.w, o.h);
    this.mat = e.mats.lit(
      /* glsl */ `
uniform mat4 uVp;
out vec3 vP;
out vec3 vG;
out vec2 vQ;
out vec3 vN;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.);
  vP = w.xyz;
  vG = position + uAt;
  vQ = position.xy;
  vN = normalize(mat3(modelMatrix) * vec3(0., 0., 1.));
  gl_Position = uVp * viewMatrix * w;
  gl_Position.z = gl_Position.z * .04 - .96 * gl_Position.w;
}`.replace('uniform mat4 uVp;', 'uniform mat4 uVp;\nuniform vec3 uAt;'),
      /* glsl */ `
uniform vec3 uEyeG;       // eye in the space of the weapon
uniform vec3 uHalf;       // half width, half height, radius of the corners
uniform vec4 uTint;
uniform vec4 uMark;       // kind, radius of the dot, radius of the ring, magnification
uniform float uMarks[5];
uniform vec3 uColor;
uniform sampler2D uMeter, uNoise;
uniform float uNight;
uniform float uLens;      // tangent of half the view angle of the world / of the weapon
uniform float uOpen;      // 1 = the magnified picture is seen through the eyepiece
in vec3 vP;
in vec3 vG;
in vec2 vQ;
in vec3 vN;
out vec4 oColor;
float rbox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
/** Exposure of the picture, so that the mark keeps its brightness on the screen. Same formula as in post.ts. */
float exposure() {
  vec2 ev = exp(texelFetch(uMeter, ivec2(0), 0).rg);
  float ex = clamp(min(.17 / ev.x, .92 / ev.y), .1, mix(1.9, 9., uNight));
  return mix(ex, pow(ex, .62), uNight);
}
float line(float d, float w, float px) { return smoothstep(px, -px, abs(d) - w); }
void main() {
  float edge = rbox(vQ, uHalf.xy, uHalf.z);
  float fw = fwidth(edge);
  if (edge > fw) discard;
  float inside = smoothstep(fw, -fw, edge);
  vec3 d = vG - uEyeG;
  vec2 a = d.xy / -d.z * uLens;    // tangent of the angles against the axis of the sight, as the world camera sees them
  float px = length(fwidth(a)) * .5;
  float ex = exposure();
  vec3 V = normalize(cameraPosition - vP);
  vec3 N = vN;
  float nv = max(dot(N, V), 0.);
  // Coated glass: hardly any reflection straight on, coloured at flat angles.
  float F = .006 + .34 * pow(1. - nv, 4.);
  vec3 R = reflect(-V, N);
  vec3 refl = envSample(R, .02) * F * mix(vec3(1.), vec3(.55, .75, 1.3), .5);
  // The rim of the window is a little darker than its middle.
  float rim = smoothstep(-min(uHalf.x, uHalf.y) * .10, 0., edge);
  vec3 through = uTint.rgb * uTint.a * (1. - .3 * rim);
  vec3 mark = vec3(0.);
  float ink = 0.;
  float r = length(a);
  if (uMark.x < 3.5) {
    // True size plus the little that a bright point grows in the eye, never smaller than the picture can show.
    float dot_ = max(uMark.y + .00022, px * 1.05);
    float k = smoothstep(dot_ + px * .5, dot_ - px * .5, r);
    float halo = exp(-r * r / (dot_ * dot_ * 5.)) * .10;
    float ring = 0.;
    if (uMark.z > 0.) {
      float w = max(uMark.z * .036, px * .5);
      ring = line(r - uMark.z, w, px * .5);
      if (uMark.x > 2.5) {
        // Four short lines reach out from the ring.
        vec2 q = abs(a);
        float far = max(q.x, q.y), off = min(q.x, q.y);
        ring = max(ring, line(off, w, px * .5) * smoothstep(px * .5, -px * .5, abs(far - uMark.z * 1.14) - uMark.z * .14));
        // A hologram is made of fine grain.
        ring *= .85 + .3 * texture(uNoise, gl_FragCoord.xy / 37.).r;
      }
    }
    // Strong red light covers what is behind it.
    float on = max(k, ring);
    mark = uColor * (max(k * 3.2, ring * 2.4) + halo) / ex;
    oColor = vec4((refl + mark) * inside, mix(1., through.g * (1. - .82 * on), inside));
    return;
  }
  // Scope: the mark is magnified together with the picture.
  vec2 b = a / uMark.w;
  float p2 = px / uMark.w;
  float field = tan(${(SCOPE_FIELD / 2) * RAD});
  // Red chevron: a thin roof, its tip is the point of aim, so nothing covers the target. Size 5.5 minutes of angle.
  float down = -b.y, e = p2 * .5;
  float roof = down - abs(b.x) * 1.9;
  float thick = max(${(1.9 * MOA).toFixed(7)}, p2 * 1.7);
  float chev = smoothstep(-e, e, roof) * smoothstep(e, -e, roof - thick) * smoothstep(e, -e, down - ${(5.5 * MOA).toFixed(7)});
  mark = vec3(1., .07, .035) * chev * 2.2 / ex;
  // Lines below for greater distances, as wide as shoulders at that distance.
  float thin = max(p2 * .5, ${(0.3 * MOA).toFixed(7)});
  ink = line(b.x, thin, e) * smoothstep(-e, e, down - ${(7.5 * MOA).toFixed(7)}) * smoothstep(e, -e, down - uMarks[4] - ${(3 * MOA).toFixed(7)});
  for (int i = 0; i < 5; i++) {
    float dist = 200. + 100. * float(i);
    ink = max(ink, line(b.y + uMarks[i], thin, e) * smoothstep(e, -e, abs(b.x) - .2413 / dist));
  }
  // Edge of the magnified picture, a soft shadow that closes in when the eye is not behind the glass.
  float rr = length(b - uEyeG.xy * vec2(-.35)) / field;
  float open = uOpen * smoothstep(1.02, .93, rr);
  oColor = vec4((refl * .6 + mark * open) * inside, mix(1., open * uTint.a * (1. - ink * .94) * (1. - .8 * chev), inside));
}`,
      {
        uVp: u.uVp, uAt: { value: this.at }, uEyeG: { value: this.eyeAt }, uHalf: { value: new THREE.Vector3(o.w / 2, o.h / 2, o.r) }, uTint: { value: new THREE.Vector4(...GLASS[sight]!) },
        uMark: { value: new THREE.Vector4(KIND[sight], Math.tan((s.dotMoa * MOA) / 2), Math.tan((s.ringMoa * MOA) / 2), s.magnification) }, uMarks: { value: marks }, uColor: { value: new THREE.Vector3(1, 0.045, 0.02) },
        uMeter: { value: null }, uNight: { value: 0 }, uLens: { value: 1 }, uOpen: { value: 0 },
      },
      { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.SrcAlphaFactor },
    );
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.position.copy(this.at);
    this.mesh.renderOrder = 1000;
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(1);
  }

  update(v: ViewModel, ads: number, cam: THREE.PerspectiveCamera): void {
    // The camera is the origin of the space in front of the eye.
    this.eyeAt.set(0, 0, 0).applyMatrix4(this.inv.copy(v.gun.matrix).invert());
    const m = this.mat.uniforms;
    m.uMeter!.value = this.e.post.meter;
    m.uNight!.value = this.e.sky.state.night;
    const cut = this.u.uCut.value as THREE.Vector4;
    cut.set(0, 0, 0, 0);
    this.e.post.fx.scope = 0;
    m.uLens!.value = this.scope ? 1 : Math.tan((this.e.camera.fov * RAD) / 2) / Math.tan((cam.fov * RAD) / 2);
    if (!this.scope) return;
    const d = v.eye - this.at.z;
    // Half of the magnified picture on the screen, as a share of half the height.
    const apparent = Math.min(Math.tan(((SCOPE_FIELD * SIGHTS.TRIJICON.magnification) / 2) * RAD), (this.o.r * 0.97) / d);
    const half = apparent / Math.tan((cam.fov * RAD) / 2);
    this.scopeFov = (2 * Math.atan(apparent / SIGHTS.TRIJICON.magnification / half)) / RAD;
    const open = THREE.MathUtils.smoothstep(ads, 0.78, 0.97);
    m.uOpen!.value = open;
    if (open <= 0) return;
    // The parts of the scope behind the glass must not stand in the picture.
    const c = PC.set(this.at.x, this.at.y, this.at.z, 1).applyMatrix4(v.gun.matrix).applyMatrix4(cam.projectionMatrix);
    cut.set(c.x / c.w, c.y / c.w, half * 0.985, cam.aspect);
    this.e.post.fx.scope = open;
    this.e.post.fx.scopeAt.set(cut.x, cut.y, half, cam.aspect);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}
const PC = new THREE.Vector4();
