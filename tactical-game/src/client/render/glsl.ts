/** Shading shared by everything in the world: moving sun, baked ambient light, lamps, short lived point lights, reflections and air. */

export const LIGHT_UNIFORMS = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2DShadow;
precision highp sampler2DArray;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform vec3 uSkyZen;
uniform vec3 uSkyHor;
uniform vec3 uBounceCol;
uniform vec3 uLampCol;
uniform vec4 uKey;
uniform vec3 uFogCol;
uniform vec3 uFogSun;
uniform vec4 uFogP;      // density, height falloff, largest amount, density of the ground haze
uniform vec4 uAir;       // wetness, rain, dust in the air, time
uniform samplerCube uEnv;
uniform vec2 uEnvP;      // strength, highest mip level
uniform sampler2DShadow uSh0;
uniform sampler2DShadow uSh1;
uniform sampler2DShadow uSh2;
uniform mat4 uShM0;
uniform mat4 uShM1;
uniform mat4 uShM2;
uniform vec4 uShT;       // texel size of the three maps in metres, softness in metres
uniform vec4 uShN;       // 1 / resolution of the three maps, maps in use
uniform vec4 uPL[NPL];   // position and reach of the point lights
uniform vec3 uPC[NPL];
`;

export const LIGHTING = /* glsl */ `
#define PI 3.14159265
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }

/** Softened lookup. Where the middle and four samples on the rim agree, no edge of a shadow is near. Only at an edge all the others are taken. */
float shTap(sampler2DShadow s, vec3 p, float r, float rot) {
  float a = 0.;
#if SHADOW_TAPS > 4
  vec2 d = vec2(cos(rot), sin(rot)) * r;
  float m = textureLod(s, p, 0.);
  a = m + textureLod(s, vec3(p.xy + d, p.z), 0.) + textureLod(s, vec3(p.xy - d, p.z), 0.) + textureLod(s, vec3(p.x - d.y, p.y + d.x, p.z), 0.) + textureLod(s, vec3(p.x + d.y, p.y - d.x, p.z), 0.);
  if (a < .001 || a > 4.999) return m;
  a = 0.;
#endif
  for (int i = 0; i < SHADOW_TAPS; i++) {
    float t = float(i) + .5;
    float q = sqrt(t / float(SHADOW_TAPS)) * r;
    float w = t * 2.39996 + rot;
    a += textureLod(s, vec3(p.xy + vec2(cos(w), sin(w)) * q, p.z), 0.);
  }
  return a / float(SHADOW_TAPS);
}
/** Place in a shadow map, a step along the normal in front of the surface: as far as the filter reaches, so that at no angle of the sun a wall throws dots of shadow on itself.
    t: metres per texel, r: radius of the filter in texels, sn: sine of the angle between the normal and the sun. */
vec3 shAt(mat4 m, vec3 P, vec3 N, float t, float r, float sn) { return (m * vec4(P + N * t * (.5 + (r + .2) * sn), 1.)).xyz; }
float inBox(vec3 p, float m) {
  vec3 d = .5 - abs(p - .5);
  return min(min(d.x, d.y), d.z) / m;
}
/** Share of the sun that reaches P. Every map covers a wider area than the one before. */
float sunShadow(vec3 P, vec3 N) {
  if (uSunCol.g <= 0.) return 0.;
  float nl = clamp(dot(N, uSunDir), 0., 1.);
  if (nl <= 0.) return 0.;
  // Light that only grazes a wall fades out before it stops, otherwise two walls in nearly one line would be light and dark.
  float graze = smoothstep(0., .07, nl);
  float sn = sqrt(1. - nl * nl);
  float rot = ign(gl_FragCoord.xy) * 6.2832;
#if SHADOW_MAPS > 0
  float r0 = max(uShT.w / uShT.x, 1.1);
  vec3 p0 = shAt(uShM0, P, N, uShT.x, r0, sn);
  float k0 = inBox(p0, .06);
  if (k0 >= 1.) return graze * shTap(uSh0, p0, r0 * uShN.x, rot);
#endif
#if SHADOW_MAPS > 1
  float r1 = max(uShT.w / uShT.y, 1.1);
  vec3 p1 = shAt(uShM1, P, N, uShT.y, r1, sn);
  float k1 = inBox(p1, .05);
  if (k1 >= 1.) {
    float s1 = shTap(uSh1, p1, r1 * uShN.y, rot);
    return graze * (k0 > 0. ? mix(s1, shTap(uSh0, p0, r0 * uShN.x, rot), k0) : s1);
  }
#endif
  float r2 = max(uShT.w / uShT.z, .9);
  vec3 p2 = shAt(uShM2, P, N, uShT.z, r2, sn);
  if (inBox(p2, .002) < 1.) return graze;
  float s2 = shTap(uSh2, p2, r2 * uShN.z, rot);
#if SHADOW_MAPS > 1
  if (k1 > 0.) s2 = mix(s2, shTap(uSh1, p1, r1 * uShN.y, rot), k1);
#elif SHADOW_MAPS > 0
  if (k0 > 0.) s2 = mix(s2, shTap(uSh0, p0, r0 * uShN.x, rot), k0);
#endif
  return graze * s2;
}

#if defined(VIEW) || defined(CABIN)
/** Weapon and arms in front of the eye throw shadows on each other through a map of their own. In the maps of the world they are looked up
    a little closer to the sun, outside of the player's own body. The inside of a vehicle does the same with a map of the whole cabin. */
uniform sampler2DShadow uOwnS;
uniform mat4 uOwnM;
uniform vec3 uOwnP;      // texel in metres, 1 / resolution, way towards the sun
float sunAt(vec3 P, vec3 N) {
  float a = sunShadow(P + uSunDir * uOwnP.z, N);
#ifdef OWN_SHADOW
  if (a > 0.) {
    float nl = clamp(dot(N, uSunDir), 0., 1.);
    vec3 p = (uOwnM * vec4(P + N * uOwnP.x * (1.4 + 2.2 * (1. - nl)), 1.)).xyz;
    if (inBox(p, .01) >= 1.) a *= shTap(uOwnS, p, 2.1 * uOwnP.y, ign(gl_FragCoord.xy) * 6.2832);
  }
#endif
#ifdef SUN_SHARE
  a *= SUN_SHARE;
#endif
  return a;
}
#else
#define sunAt sunShadow
#endif

struct Surf {
  vec3 albedo;
  vec3 N;       // shaded normal
  vec3 G;       // normal of the geometry
  float rough;
  float metal;
  float ao;
};
/** Baked light at a point: open sky, bounced sun (already weighted by the hour) and lamps. */
struct Baked { float sky; float bounce; float lamp; };

vec3 ambient(Baked b, vec3 N, vec3 G) {
  // Up looks into the zenith, sideways into the haze, brighter towards the sun.
  vec3 sky = mix(uSkyHor, uSkyZen, clamp(N.y * .55 + .45, 0., 1.)) * (1. + .22 * dot(N.xz, uSunDir.xz));
  // Relief of the normal map: light comes mostly from above, bounced light from below.
  float rel = clamp(1. + .55 * (N.y - G.y) + .35 * dot(N.xz - G.xz, uSunDir.xz), .45, 1.6);
  // A little light in closed rooms, a design choice so that they stay readable.
  return sky * (b.sky + .03 * (1. - b.sky)) * rel + uBounceCol * b.bounce * clamp(1. - .4 * (N.y - G.y), .6, 1.4) + uLampCol * b.lamp;
}
float ggx(float nh, float a) { float d = nh * nh * (a * a - 1.) + 1.; return a * a / (PI * d * d + 1e-7); }
float visib(float nv, float nl, float a) { float k = a * .5; return .25 / ((nv * (1. - k) + k) * (nl * (1. - k) + k) + 1e-5); }
vec3 envBrdf(vec3 F0, float rough, float nv) {
  const vec4 c0 = vec4(-1., -.0275, -.572, .022);
  const vec4 c1 = vec4(1., .0425, 1.04, -.04);
  vec4 r = rough * c0 + c1;
  float a004 = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
  vec2 ab = vec2(-1.04, 1.04) * a004 + r.zw;
  return F0 * ab.x + ab.y;
}
vec3 specLight(vec3 N, vec3 V, vec3 L, float a, vec3 F0) {
  vec3 H = normalize(V + L);
  float nh = max(dot(N, H), 0.), nv = max(dot(N, V), 1e-3), nl = max(dot(N, L), 0.), vh = max(dot(V, H), 0.);
  return (F0 + (1. - F0) * pow(max(1. - vh, 0.), 5.)) * ggx(min(nh, 1.), a) * visib(nv, nl, a) * nl * PI;
}
vec3 envSample(vec3 R, float rough) { return textureLod(uEnv, vec3(R.x, R.y, R.z), sqrt(rough) * uEnvP.y).rgb * uEnvP.x; }

vec3 pointLights(Surf s, vec3 P, vec3 V, vec3 F0, vec3 dif) {
  vec3 o = vec3(0.);
  for (int i = 0; i < NPL; i++) {
    float r = uPL[i].w;
    if (r <= 0.) continue;
    vec3 L = uPL[i].xyz - P;
    float d2 = dot(L, L);
    if (d2 > r * r) continue;
    float f = 1. - d2 * d2 / (r * r * r * r);
    L *= inversesqrt(d2 + 1e-5);
    vec3 E = uPC[i] * f * f / (d2 + .25);
    float nl = max(dot(s.N, L), 0.);
    o += E * (dif * (nl * .85 + .15 * max(dot(s.G, L), 0.)) + specLight(s.N, V, L, max(s.rough * s.rough, .02), F0));
  }
  return o;
}

/** Highlights on edges and on relief finer than a pixel would sparkle with every movement. The surface counts as rougher there, as far as its normals differ inside of one pixel. */
float calm(float a, vec3 N) {
  vec3 u = dFdx(N), v = dFdy(N);
  return sqrt(a * a + min(.5 * (dot(u, u) + dot(v, v)), .18));
}

vec3 shade(Surf s, vec3 P, Baked b) {
  vec3 V = normalize(cameraPosition - P);
  float nv = max(dot(s.N, V), 1e-3);
  vec3 F0 = mix(vec3(.04), s.albedo, s.metal);
  vec3 dif = s.albedo * (1. - s.metal);
  float a = calm(max(s.rough * s.rough, .0025), s.N);
  s.rough = sqrt(a);
  vec3 amb = ambient(b, s.N, s.G) * s.ao;
  vec3 c = dif * amb;
  float nl = max(dot(s.N, uSunDir), 0.);
  if (nl > 0. && dot(s.G, uSunDir) > 0.) {
    float sh = sunAt(P, s.G);
    if (sh > 0.) c += uSunCol * sh * (dif * nl + specLight(s.N, V, uSunDir, a, F0));
  }
  // Reflections are held back where little sky reaches the surface.
  vec3 R = reflect(-V, s.N);
  float occ = clamp(b.sky * 1.5 + b.lamp * .5, 0., 1.) * s.ao;
  occ = mix(occ, 1., .12 * (1. - s.rough));
  c += envSample(R, s.rough) * envBrdf(F0, s.rough, nv) * occ;
  c += pointLights(s, P, V, F0, dif);
  return c;
}

/** Haze that is thicker near the ground and glows towards the sun. */
vec4 airAt(vec3 P) {
  vec3 d = P - cameraPosition;
  float l = length(d);
  vec3 v = d / max(l, 1e-4);
  float k = uFogP.y;
  float h = abs(v.y) > 1e-3 ? (1. - exp(-k * v.y * l)) / (k * v.y) : l;
  float t = uFogP.x * l + uFogP.w * exp(-k * max(cameraPosition.y, -1.)) * h;
  float g = pow(max(dot(v, uSunDir), 0.), 6.);
  return vec4(mix(uFogCol, uFogSun, g), min(1. - exp(-t), uFogP.z));
}
/** Keeps broken numbers out of the picture and the reflections, and limits the brightest highlights. */
vec3 safe(vec3 c) { return any(isnan(c)) ? vec3(0.) : clamp(c, vec3(0.), vec3(24.)); }
vec3 fog(vec3 c, vec3 P) { vec4 a = airAt(P); return mix(c, a.rgb, a.a); }

mat3 frameOf(vec3 N, vec3 P, vec2 uv) {
  vec3 q0 = dFdx(P), q1 = dFdy(P);
  vec2 s0 = dFdx(uv), s1 = dFdy(uv);
  vec3 a = cross(q1, N), b = cross(N, q0);
  vec3 T = a * s0.x + b * s1.x, B = a * s0.y + b * s1.y;
  float d = max(dot(T, T), dot(B, B));
  float k = d < 1e-24 ? 0. : inversesqrt(d);
  return mat3(T * k, B * k, N);
}
vec3 bumped(mat3 F, vec2 n, float k) {
  n = (n * 2. - 1.) * k;
  // Never zero in the direction of the surface, a flat texture mapping would give a vector without length.
  return normalize(F * vec3(n, sqrt(max(.05, 1. - dot(n, n)))));
}
`;
