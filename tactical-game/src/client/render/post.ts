import * as THREE from 'three';

/** Depth of the weapon in front of the eye: it is drawn into the first 0.04 of the range, near 0.012 and far 6 metres (see viewmodel.ts). */
const NEAR_DEPTH = /* glsl */ `
#define OWN .0405
float away(float d) { return .144 / max(6.012 - (d - .02) / .02 * 5.988, .02); }`;
/** Smoke, beams and glare from the half size picture over the world. At an edge only those of its pixels count that look as far as this place does. */
const OVER = /* glsl */ `
uniform sampler2D uAir, uD;
uniform vec3 uClip;          // near, far, 1 = there is something in the air
float metres(float d) { return uClip.x * uClip.y / (uClip.y - d * (uClip.y - uClip.x)); }
vec4 airAt(vec2 uv, float d) {
  ivec2 m = textureSize(uAir, 0) - 1;
  vec2 q = uv * vec2(m + 1) - .5, f = fract(q);
  ivec2 i = ivec2(floor(q));
  float z = metres(d), w = 0.;
  vec4 a = vec4(0.);
  for (int k = 0; k < 4; k++) {
    ivec2 o = ivec2(k & 1, k >> 1), c = clamp(i + o, ivec2(0), m);
    vec2 b = mix(1. - f, f, vec2(o));
    float p = (b.x * b.y + .02) / (.06 + abs(metres(texelFetch(uD, c * 2, 0).r) - z) / z);
    a += texelFetch(uAir, c, 0) * p;
    w += p;
  }
  return a / w;
}
vec3 through(vec3 c, vec4 a) { return c * a.a + a.rgb; }`;
const VERT = 'out vec2 vUv; void main() { vUv = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }';

export interface PostTier {
  samples: number;
  ao: boolean;
  bloom: number;
  /** Samples of the blur on the weapon close to the eye while aiming, 0 = none. */
  dof: number;
}
/** Short lived screen states set by the game. */
export interface ScreenFx {
  suppression: number;
  /** 0 = healthy, 1 = nearly down. */
  hurt: number;
  flash: number;
  /** Night vision, 0-1. */
  nvg: number;
  /** Aiming: softens what is close to the eye. */
  ads: number;
  /** A magnifying scope: how far the picture in the eyepiece has taken over, its middle and half height on the screen and the aspect. */
  scope: number;
  scopeAt: THREE.Vector4;
  /** 1 = the eye is inside of a vehicle. */
  cabin: number;
}

/** HDR target, contact shading, glow, eye adaptation and the film look. */
export class Post {
  hdr!: THREE.WebGLRenderTarget;
  readonly fx: ScreenFx = { suppression: 0, hurt: 0, flash: 0, nvg: 0, ads: 0, scope: 0, cabin: 0, scopeAt: new THREE.Vector4(0, 0, 0.5, 1) };
  private readonly scene = new THREE.Scene();
  private readonly cam = new THREE.Camera();
  private readonly quad: THREE.Mesh;
  private chain: THREE.WebGLRenderTarget[] = [];
  private ao: THREE.WebGLRenderTarget | null = null;
  private aoRaw: THREE.WebGLRenderTarget | null = null;
  private near: THREE.WebGLRenderTarget | null = null;
  /** Half size picture of everything that hangs in the air. Alpha: share of the world behind it that still shows. */
  private air: THREE.WebGLRenderTarget | null = null;
  private airy = false;
  private readonly eye: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private eyeAt = 0;
  private readonly m: Record<'down' | 'up' | 'ao' | 'blur' | 'near' | 'meter' | 'final', THREE.ShaderMaterial>;
  private first = true;
  width = 1;
  height = 1;

  private readonly r: THREE.WebGLRenderer;
  private readonly tier: PostTier;
  constructor(r: THREE.WebGLRenderer, tier: PostTier, noise: THREE.Texture) {
    this.r = r;
    this.tier = tier;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.quad = new THREE.Mesh(g);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    const mat = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, defines: Record<string, string> = {}): THREE.ShaderMaterial =>
      new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: `precision highp float; precision highp sampler2D; in vec2 vUv; ${fragmentShader}`, uniforms, defines, depthTest: false, depthWrite: false });
    const one = (): THREE.WebGLRenderTarget => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.eye = [one(), one()];
    this.m = {
      down: mat(
        /* glsl */ `
uniform sampler2D uT, uAir; uniform vec2 uPx; uniform vec2 uFirst; out vec4 o;
vec3 q(vec2 d) {
  vec3 c = texture(uT, vUv + d * uPx).rgb;
  if (uFirst.y > .5) { vec4 a = texture(uAir, vUv + d * uPx); c = c * a.a + a.rgb; }
  if (uFirst.x > .5) c = min(c, vec3(12.)) / (1. + max(c.r, max(c.g, c.b)) * .25);
  return c;
}
void main() {
  vec3 a = q(vec2(-1., -1.)) + q(vec2(1., -1.)) + q(vec2(-1., 1.)) + q(vec2(1., 1.));
  vec3 b = q(vec2(-2., 0.)) + q(vec2(2., 0.)) + q(vec2(0., -2.)) + q(vec2(0., 2.));
  o = vec4(a * .16 + b * .06 + q(vec2(0.)) * .12, 1.);
}`,
        { uT: { value: null }, uAir: { value: null }, uPx: { value: new THREE.Vector2() }, uFirst: { value: new THREE.Vector2() } },
      ),
      up: mat(
        /* glsl */ `
uniform sampler2D uT, uB; uniform vec2 uPx; uniform float uK; out vec4 o;
void main() {
  vec3 c = vec3(0.);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) c += texture(uT, vUv + vec2(x, y) * uPx).rgb * (x == 0 ? 2. : 1.) * (y == 0 ? 2. : 1.);
  o = vec4(mix(texture(uB, vUv).rgb, c / 16., uK), 1.);
}`,
        { uT: { value: null }, uB: { value: null }, uPx: { value: new THREE.Vector2() }, uK: { value: 0.6 } },
      ),
      ao: mat(
        /* glsl */ `
uniform sampler2D uD; uniform mat4 uPI; uniform vec2 uPx; uniform float uScale; out vec4 o;
// Always reads whole texels: the half size target would otherwise sample exactly between two of them.
vec3 px(ivec2 i) { ivec2 s = textureSize(uD, 0); i = clamp(i, ivec2(0), s - 1); float d = texelFetch(uD, i, 0).r; vec4 p = uPI * vec4(vec3((vec2(i) + .5) / vec2(s), d) * 2. - 1., 1.); return p.xyz / p.w; }
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy) * 2;
  float d = texelFetch(uD, c, 0).r;
  if (d >= 1. || d < .06) { o = vec4(1.); return; }
  vec3 P = px(c);
  vec3 l = px(c - ivec2(1, 0)), r = px(c + ivec2(1, 0)), b = px(c - ivec2(0, 1)), t = px(c + ivec2(0, 1));
  vec3 dx = abs(l.z - P.z) < abs(r.z - P.z) ? P - l : r - P, dy = abs(b.z - P.z) < abs(t.z - P.z) ? P - b : t - P;
  vec3 N = normalize(cross(dx, dy));
  float rot = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) * 6.2831853;
  float R = .62, a = 0.;
  float rs = clamp(R * uScale / -P.z, 2. * uPx.y, .16);
  for (int i = 0; i < 11; i++) {
    float k = (float(i) + .5) / 11., w = float(i) * 2.39996 + rot;
    vec3 v = px(c + ivec2(round(vec2(cos(w), sin(w)) * rs * k * k / uPx.y))) - P;
    float vv = dot(v, v), vn = dot(v, N) - .012 - .002 * -P.z;
    float f = max(R * R - vv, 0.) / (R * R);
    a += f * f * max(vn / (sqrt(vv) + .02), 0.);
  }
  // Distance goes along for the edge aware blur.
  o = vec4(pow(clamp(1. - a * 2.6 / 11. * 1.6, 0., 1.), 1.35), -P.z, 0., 1.);
}`,
        { uD: { value: null }, uPI: { value: new THREE.Matrix4() }, uPx: { value: new THREE.Vector2() }, uScale: { value: 1 } },
      ),
      blur: mat(
        /* glsl */ `
uniform sampler2D uT; out vec4 o;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy), s = textureSize(uT, 0) - 1;
  vec2 m = texelFetch(uT, c, 0).rg;
  float a = 0., w = 0.;
  for (int y = -2; y <= 1; y++) for (int x = -2; x <= 1; x++) {
    vec2 q = texelFetch(uT, clamp(c + ivec2(x, y), ivec2(0), s), 0).rg;
    float k = max(0., 1. - abs(q.g - m.g) / (.04 + m.g * .035));
    a += q.r * k; w += k;
  }
  o = vec4(w > 0. ? a / w : m.r);
}`,
        { uT: { value: null } },
      ),
      // The eye looks into the distance while aiming: parts of the weapon close to it get soft, the target and the mark stay sharp.
      // Every sample spreads as far as its own distance asks for, so soft edges reach out over the picture behind them.
      near: mat(
        /* glsl */ `
uniform sampler2D uT, uD; uniform vec2 uPx; uniform vec2 uK; layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1;
${NEAR_DEPTH}
void main() {
  float rot = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) * 6.2831853;
  vec3 g = vec3(0.), b = vec3(0.);
  float ga = 0., ba = 0.;
  for (int i = 0; i < DOF; i++) {
    float r = sqrt((float(i) + .5) / float(DOF)) * uK.y, a = float(i) * 2.39996 + rot;
    vec2 q = vUv + vec2(cos(a), sin(a)) * r * uPx;
    float d = textureLod(uD, q, 0.).r;
    vec3 c = min(textureLod(uT, q, 0.).rgb, vec3(16.));
    if (d < OWN) {
      float s = min(uK.x / away(d), uK.y);
      float w = smoothstep(s + 1., s - 1., r) / max(s * s, 2.2) * smoothstep(1.2, 2.6, s);
      g += c * w;
      ga += w;
    } else { b += c; ba += 1.; }
  }
  o0 = vec4(g / max(ga, 1e-5), clamp(ga * uK.y * uK.y / float(DOF), 0., 1.));
  o1 = vec4(ba > 0. ? b / ba : vec3(0.), ba / float(DOF));
}`,
        { uT: { value: null }, uD: { value: null }, uPx: { value: new THREE.Vector2() }, uK: { value: new THREE.Vector2(1, 12) } },
        { DOF: String(Math.max(1, tier.dof)) },
      ),
      meter: mat(
        /* glsl */ `
uniform sampler2D uT, uLast; uniform float uDt, uFirst; out vec4 o;
void main() {
  float s = 0., w = 0., hi = 0.;
  for (int y = 0; y < 8; y++) for (int x = 0; x < 12; x++) {
    vec2 uv = (vec2(x, y) + .5) / vec2(12., 8.);
    vec2 c = (uv - .5) * vec2(1.5, 1.7);
    float k = exp(-dot(c, c) * 2.4);
    vec3 q = textureLod(uT, uv, 0.).rgb;
    float l = max(dot(q, vec3(.2126, .7152, .0722)), 1e-5);
    s += log(l) * k;
    hi += l * l * l * l * (.25 + k);
    w += k;
  }
  // Average brightness and the level of the bright areas, both as logarithms.
  vec2 now = vec2(s / w, .25 * log(hi / (w + 24.))), old = texelFetch(uLast, ivec2(0), 0).rg;
  vec2 rate = vec2(now.x > old.x ? 2.6 : 1.1, now.y > old.y ? 5. : 1.1);
  o = vec4(uFirst > .5 ? now : mix(old, now, 1. - exp(-uDt * rate)), 0., 1.);
}`,
        { uT: { value: null }, uLast: { value: null }, uDt: { value: 0.016 }, uFirst: { value: 1 } },
      ),
      final: mat(
        /* glsl */ `
uniform sampler2D uT, uBloom, uAo, uEye, uNoise; uniform vec2 uPx; uniform float uTime, uNight, uAspect; uniform vec4 uFx, uFx2, uScope; out vec4 o;
${NEAR_DEPTH}
${OVER}
#ifdef DOF
uniform sampler2D uNearA, uNearB; uniform vec2 uK;
#endif
/** ACES Filmic: the RRT and ODT fit by Stephen Hill, the same one three.js uses, including its 1 / 0.6 scale. */
vec3 aces(vec3 c) {
  const mat3 I = mat3(.59719, .07600, .02840, .35458, .90834, .13383, .04823, .01566, .83777);
  const mat3 O = mat3(1.60475, -.10208, -.00327, -.53108, 1.10813, -.07276, -.07367, -.00605, 1.07602);
  c = I * (c / .6);
  c = (c * (c + .0245786) - .000090537) / (c * (.983729 * c + .4329510) + .238081);
  return clamp(O * c, 0., 1.);
}
void main() {
  vec2 p = vUv - .5;
  float r2 = dot(p * vec2(uAspect, 1.), p * vec2(uAspect, 1.));
  float sup = uFx.x, hurt = uFx.y, flash = uFx.z, nvg = uFx.w;
  vec2 uv = vUv;
  if (sup > .3) uv += (texture(uNoise, vec2(uTime * .37, uTime * .21)).rg - .5) * .006 * (sup - .3);
  vec3 c;
  // Lens: colours part slightly towards the edges.
  float ca = (.00012 + .004 * sup + .003 * hurt) * r2 * 4.;
  c.r = texture(uT, uv - p * ca).r;
  c.g = texture(uT, uv).g;
  c.b = texture(uT, uv + p * ca).b;
#ifdef SHARPEN
  vec3 n = texture(uT, uv + vec2(uPx.x, 0.)).rgb + texture(uT, uv - vec2(uPx.x, 0.)).rgb + texture(uT, uv + vec2(0., uPx.y)).rgb + texture(uT, uv - vec2(0., uPx.y)).rgb;
  c = max(c + (c - n * .25) * .38 * (1. - sup * .6), c * .5);
#endif
#ifdef AO
  // Contact shading belongs to surfaces, not to the smoke in front of them.
  float ao = texture(uAo, uv).r;
  c *= mix(mix(ao, 1., clamp(dot(c, vec3(.3)) * .16, 0., .55)), 1., uFx2.y);
#endif
  float depth = textureLod(uD, uv, 0.).r;
  vec4 veil = vec4(0., 0., 0., 1.);
  if (uClip.z > .5) {
    veil = airAt(uv, depth);
    // Nothing lies over the weapon. The glass of a sight keeps its mark: there the picture holds more light than comes from the world, see optics.ts.
    if (depth >= OWN) c = mix(through(c, veil), c, smoothstep(.9, .5, texture(uT, uv).a));
  }
#ifdef DOF
  if (uFx2.x > .01) {
    vec2 hp = uPx;
    vec4 n = vec4(0.);
    for (int i = 0; i < 4; i++) {
      vec4 t = texture(uNearA, uv + hp * vec2(i & 1, i >> 1) * 2. - hp);
      n += vec4(t.rgb * t.a, t.a);
    }
    n = vec4(n.rgb / max(n.a, 1e-4), n.a * .25);
    vec4 f = texture(uNearB, uv);
    if (uClip.z > .5) f.rgb = through(f.rgb, texture(uAir, uv));
    float soft = depth < OWN ? smoothstep(1.2, 2.6, uK.x / away(depth)) : 0.;
    vec3 base = mix(c, f.a > .02 ? f.rgb : n.rgb, soft * uFx2.x);
    c = mix(base, n.rgb, n.a * uFx2.x);
  }
#endif
  vec3 glow = texture(uBloom, uv).rgb;
  float scope = 0.;
  if (uFx2.y > 0.) {
    // Everything beside the eyepiece is far out of focus.
    vec2 q = (vUv * 2. - 1. - uScope.xy) * vec2(uScope.w, 1.) / uScope.z;
    float d = length(q);
    scope = smoothstep(1.0, 1.05, d) * uFx2.y;
    if (scope > 0.) {
      vec3 b = vec3(0.);
      float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) * 6.2831853;
      for (int i = 0; i < 12; i++) {
        float a = float(i) * 2.39996 + n, k = sqrt((float(i) + .5) / 12.) * .035 * uFx2.y;
        b += texture(uT, uv + vec2(cos(a) / uAspect, sin(a)) * k).rgb;
      }
      c = mix(c, through(b / 12., veil) * mix(1., .10, smoothstep(1., 1.5, d)), scope);
    }
  }
  vec2 ev = exp(texelFetch(uEye, ivec2(0), 0).rg);
  // Middle grey for the average, but bright walls and the sky never rise above the shoulder of the curve.
  // In a vehicle the dark cabin fills most of the picture. There the eye stays with the bright world behind the windows.
  float ex = clamp(min(.17 / ev.x, mix(.92, .28, uFx2.z) / ev.y), .1, mix(1.9, 9., uNight));
  // The eye does not lift the night to daylight.
  ex = mix(ex, pow(ex, .62), uNight);
  c = mix(c, glow, .03 + .05 * uNight + .05 * sup) * ex;
  float edge = smoothstep(.1, .95, r2);
  c = mix(c, vec3(dot(c, vec3(.3, .6, .1))), sup * .5 + hurt * .55);
  if (nvg > 0.) {
    float l = dot(c, vec3(.35, .55, .25)) * 3.4 + .012;
    l *= .86 + .3 * texture(uNoise, vUv * vec2(uAspect, 1.) * 2.7 + fract(uTime * vec2(7.13, 3.77))).r;
    vec3 g = l * vec3(.42, 1.08, .62);
    float tube = smoothstep(.27, .235, min(dot((p - vec2(.14, 0.)) * vec2(uAspect, 1.) * 1.02, (p - vec2(.14, 0.)) * vec2(uAspect, 1.) * 1.02), dot((p + vec2(.14, 0.)) * vec2(uAspect, 1.) * 1.02, (p + vec2(.14, 0.)) * vec2(uAspect, 1.) * 1.02)));
    c = mix(c, g * (.02 + tube), nvg);
  }
  c = aces(c);
  // Grade: cool shadows, warm lights, a little less colour.
  float l = dot(c, vec3(.2126, .7152, .0722));
  c = mix(vec3(l), c, 1.04 - .1 * nvg);
  c = mix(c * vec3(.955, 1., 1.045), c * vec3(1.03, 1.005, .955), smoothstep(.05, .75, l));
  c *= 1. - edge * (.26 + .5 * sup + .4 * hurt);
  c = mix(c, c * vec3(1., .42, .36) + vec3(.045, .0, .0), hurt * smoothstep(.12, .8, r2) * (.75 + .25 * sin(uTime * 5.)));
  c = mix(c, vec3(1., .985, .95), flash);
  c = pow(clamp(c, 0., 1.), vec3(1. / 2.2));
  // Grain of single pixels. It also hides the steps between the dark tones of the night.
  vec3 h = fract(vec3(gl_FragCoord.xyx) * .1031 + fract(uTime * vec3(7.13, 3.77, 5.31)));
  h += dot(h, h.yzx + 33.33);
  c += (fract((h.x + h.y) * h.z) - .5) * (.022 + .016 * uNight) * (1. - l * .6);
  o = vec4(c, 1.);
}`,
        { uT: { value: null }, uBloom: { value: null }, uAo: { value: null }, uEye: { value: null }, uNoise: { value: noise }, uPx: { value: new THREE.Vector2() }, uTime: { value: 0 }, uNight: { value: 0 }, uAspect: { value: 1 }, uFx: { value: new THREE.Vector4() }, uFx2: { value: new THREE.Vector4() }, uScope: { value: this.fx.scopeAt }, uNearA: { value: null }, uNearB: { value: null }, uD: { value: null }, uAir: { value: null }, uClip: { value: new THREE.Vector3(0.1, 1000, 0) }, uK: { value: new THREE.Vector2() } },
        { ...(tier.ao ? { AO: '1' } : {}), ...(tier.dof ? { DOF: '1' } : {}), SHARPEN: '1' },
      ),
    };
  }

  resize(w: number, h: number): void {
    w = Math.max(16, Math.floor(w));
    h = Math.max(16, Math.floor(h));
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.hdr?.depthTexture?.dispose();
    this.hdr?.dispose();
    this.ao?.dispose();
    this.aoRaw?.dispose();
    this.near?.dispose();
    this.air?.dispose();
    this.air = null;
    if (this.tier.dof) this.near = new THREE.WebGLRenderTarget(w >> 1, h >> 1, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false, count: 2 });
    for (const c of this.chain) c.dispose();
    const depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    this.hdr = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: this.tier.samples, depthTexture, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
    this.chain = [];
    for (let i = 0, a = w >> 1, b = h >> 1; i < this.tier.bloom && b > 8; i++, a >>= 1, b >>= 1) this.chain.push(new THREE.WebGLRenderTarget(a, b, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false }));
    if (this.tier.ao) {
      this.ao = new THREE.WebGLRenderTarget(w >> 1, h >> 1, { format: THREE.RedFormat, depthBuffer: false, generateMipmaps: false });
      this.aoRaw = new THREE.WebGLRenderTarget(w >> 1, h >> 1, { format: THREE.RGFormat, type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    }
  }

  private pass(m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null): void {
    this.quad.material = m;
    this.r.setRenderTarget(to);
    this.r.render(this.scene, this.cam);
  }

  /** Draws what hangs in the air into a picture of half the size. Called between the world and finish(). */
  drawAir(draw: (r: THREE.WebGLRenderer) => void): void {
    const { r } = this;
    this.air ??= new THREE.WebGLRenderTarget(this.width >> 1, this.height >> 1, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false });
    const auto = r.autoClear;
    r.autoClear = false;
    r.setRenderTarget(this.air);
    r.clear();
    draw(r);
    r.setRenderTarget(null);
    r.autoClear = auto;
    this.airy = true;
  }

  /** Draws the finished image to the canvas. */
  finish(camera: THREE.PerspectiveCamera, dt: number, time: number, night: number): void {
    const { r, m, chain } = this;
    const auto = r.autoClear;
    r.autoClear = false;
    if (this.ao) {
      const u = m.ao.uniforms;
      u.uD!.value = this.hdr.depthTexture;
      (u.uPI!.value as THREE.Matrix4).copy(camera.projectionMatrixInverse);
      (u.uPx!.value as THREE.Vector2).set(1 / this.width, 1 / this.height);
      u.uScale!.value = camera.projectionMatrix.elements[5]! * 0.5;
      this.pass(m.ao, this.aoRaw);
      m.blur.uniforms.uT!.value = this.aoRaw!.texture;
      this.pass(m.blur, this.ao);
    }
    // Blur in pixels for something one metre away; twice as strong close to a long lens.
    const ads = this.near && this.fx.scope <= 0 ? this.fx.ads : 0;
    if (this.near && ads > 0.01) {
      const u = m.near.uniforms;
      u.uT!.value = this.hdr.texture;
      u.uD!.value = this.hdr.depthTexture;
      (u.uPx!.value as THREE.Vector2).set(1 / this.width, 1 / this.height);
      (u.uK!.value as THREE.Vector2).set((this.height / 1080) * 1.15, (this.height / 1080) * 13);
      this.pass(m.near, this.near);
      m.final.uniforms.uNearA!.value = this.near.textures[0];
      m.final.uniforms.uNearB!.value = this.near.textures[1];
      (m.final.uniforms.uK!.value as THREE.Vector2).copy(u.uK!.value as THREE.Vector2);
    }
    let src: THREE.Texture = this.hdr.texture;
    let sw = this.width;
    let sh = this.height;
    m.down.uniforms.uAir!.value = m.final.uniforms.uAir!.value = this.airy ? this.air!.texture : null;
    chain.forEach((c, i) => {
      m.down.uniforms.uT!.value = src;
      (m.down.uniforms.uPx!.value as THREE.Vector2).set(1 / sw, 1 / sh);
      (m.down.uniforms.uFirst!.value as THREE.Vector2).set(i === 0 ? 1 : 0, i === 0 && this.airy ? 1 : 0);
      this.pass(m.down, c);
      src = c.texture;
      sw = c.width;
      sh = c.height;
    });
    const next = this.eye[1 - this.eyeAt]!;
    m.meter.uniforms.uT!.value = chain[Math.min(3, chain.length - 1)]!.texture;
    m.meter.uniforms.uLast!.value = this.eye[this.eyeAt]!.texture;
    m.meter.uniforms.uDt!.value = Math.min(dt, 0.25);
    m.meter.uniforms.uFirst!.value = this.first ? 1 : 0;
    this.first = false;
    this.pass(m.meter, next);
    this.eyeAt = 1 - this.eyeAt;
    for (let i = chain.length - 1; i > 0; i--) {
      // Additive blend in place is not possible while reading, so the smaller level is mixed over the larger one.
      const big = chain[i - 1]!;
      m.up.uniforms.uT!.value = chain[i]!.texture;
      m.up.uniforms.uB!.value = i - 1 === 0 ? chain[0]!.texture : big.texture;
      (m.up.uniforms.uPx!.value as THREE.Vector2).set(1 / chain[i]!.width, 1 / chain[i]!.height);
      const tmp = (this.spare[i - 1] ??= new THREE.WebGLRenderTarget(big.width, big.height, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false }));
      if (tmp.width !== big.width || tmp.height !== big.height) tmp.setSize(big.width, big.height);
      this.pass(m.up, tmp);
      chain[i - 1] = tmp;
      this.spare[i - 1] = big;
    }
    const f = m.final.uniforms;
    f.uT!.value = this.hdr.texture;
    f.uBloom!.value = chain[0]!.texture;
    f.uAo!.value = this.ao?.texture ?? null;
    f.uEye!.value = next.texture;
    f.uD!.value = this.hdr.depthTexture;
    (f.uClip!.value as THREE.Vector3).set(camera.near, camera.far, this.airy ? 1 : 0);
    (f.uPx!.value as THREE.Vector2).set(1 / this.width, 1 / this.height);
    f.uTime!.value = time % 1000;
    f.uNight!.value = night;
    f.uAspect!.value = this.width / this.height;
    (f.uFx!.value as THREE.Vector4).set(this.fx.suppression, this.fx.hurt, this.fx.flash, this.fx.nvg);
    (f.uFx2!.value as THREE.Vector4).set(ads, this.fx.scope, this.fx.cabin, 0);
    this.pass(m.final, null);
    this.airy = false;
    r.autoClear = auto;
  }
  private readonly spare: THREE.WebGLRenderTarget[] = [];

  /** One pixel with the logarithms of the average and of the bright parts of the last frame. */
  get meter(): THREE.Texture {
    return this.eye[this.eyeAt]!.texture;
  }

  /** Forget the last exposure, for example after a cut. */
  cut(): void {
    this.first = true;
  }
}
