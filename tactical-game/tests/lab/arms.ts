// Studio for hands and weapons, drawn with the code of the game: ?gun=M4&sight=EOTECH&pose=hip|aim&az=30&el=10&dist=1&fov=35&at=x,y,z&hide=arms|gun
// Angles are seen from the front right: az 0 = from the muzzle, 90 = from the right side of the shooter, 180 = from behind.
import * as THREE from 'three';
import type { Side } from '../../src/client/render/arms.ts';
import { ArmPose } from '../../src/client/render/arms.ts';
import { Armoury, placePart } from '../../src/client/render/armoury.ts';
import { Loader } from '../../src/client/render/assets.ts';
import { Materials, noiseTexture } from '../../src/client/render/materials.ts';
import { Post } from '../../src/client/render/post.ts';
import { ShadowMaps } from '../../src/client/render/shadows.ts';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number): number => Number(q.get(k) ?? d);
const gun = q.get('gun') ?? 'M4';
const sight = q.get('sight') ?? 'EOTECH';
const pose = q.get('pose') ?? 'aim';
const hide = (q.get('hide') ?? '').split(',');
const r = new THREE.WebGLRenderer({ canvas: document.getElementById('c') as HTMLCanvasElement, antialias: false, alpha: false, depth: false, stencil: false });
r.outputColorSpace = THREE.LinearSRGBColorSpace;
r.toneMapping = THREE.NoToneMapping;
const noise = noiseTexture();
r.initTexture(noise);
const mats = new Materials({ shadowMaps: 1, taps: 16, rich: true, mirror: false });
mats.shared.uNoise!.value = noise;
const post = new Post(r, { samples: 4, ao: true, bloom: 5, dof: 0 }, noise);
const scene = new THREE.Scene();
const cam = new THREE.PerspectiveCamera(num('fov', 30), innerWidth / innerHeight, 0.02, 40);

// Light of a photo studio: a key light from the front left above, a wide soft sky, a grey room for the reflections.
const S = mats.shared;
const sun = new THREE.Vector3(...((q.get('sun') ?? '-.55,.75,.45').split(',').map(Number) as [number, number, number])).normalize();
(S.uSunDir!.value as THREE.Vector3).copy(sun);
(S.uSunCol!.value as THREE.Vector3).set(1.75, 1.68, 1.55);
(S.uSkyZen!.value as THREE.Vector3).set(0.62, 0.65, 0.7);
(S.uSkyHor!.value as THREE.Vector3).set(0.6, 0.6, 0.6);
(S.uBounceCol!.value as THREE.Vector3).set(0.5, 0.48, 0.45);
const room = new THREE.Scene();
const wall = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), new THREE.ShaderMaterial({ side: THREE.BackSide, uniforms: { uSun: { value: sun } }, vertexShader: 'varying vec3 d; void main() { d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }', fragmentShader: 'varying vec3 d; uniform vec3 uSun; void main() { vec3 n = normalize(d); float box = smoothstep(.80, .86, dot(n, uSun)) * 5. + smoothstep(.90, .94, dot(n, normalize(vec3(.8, .35, -.5)))) * 2.2 + smoothstep(.93, .96, dot(n, vec3(0., 1., 0.))) * 1.5; gl_FragColor = vec4(vec3(.30 + .35 * smoothstep(-.4, .9, n.y)) + box, 1.); }' }));
room.add(wall);
const cube = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
const cc = new THREE.CubeCamera(0.1, 50, cube);
cc.update(r, room);
S.uEnv!.value = cube.texture;
(S.uEnvP!.value as THREE.Vector2).set(1, 7);

const shadows = new ShadowMaps(S, [{ half: 0.62, size: 2048, every: 1 }, { half: 3, size: 512, every: 1 }]);
(S.uShT!.value as THREE.Vector4).w = 0.004;
const probe = { value: Array.from({ length: 6 }, (_, i) => new THREE.Vector3(...([[0.8, 0.5, 0], [0.8, 0.5, 0], [1, 0.25, 0], [0.42, 0.9, 0], [0.8, 0.5, 0], [0.8, 0.5, 0]][i] as [number, number, number]))) };

const w = window as unknown as { ready: boolean; info: unknown; pick: unknown };
const BLUE: Record<string, [string, string[]]> = { M4: ['m4', ['body', 'mag', 'charge', 'bolt']], M4_LAUNCHER: ['m4', ['body', 'mag', 'charge', 'bolt']], NEGEV: ['negev', ['body', 'cover', 'mag', 'belt']], MAG: ['mag', ['body', 'cover', 'mag', 'belt']] };
const RED: Record<string, string[]> = { AK47: ['AK47'], PISTOL: ['PISTOL', 'PISTOL_SLIDE'], RPG: ['RPG', 'ROCKET'], CARLO: ['CARLO'] };

async function main(): Promise<void> {
  const arm = new Armoury(r, new Loader('/assets/guns/'), num('tier', 2) < 2, 8);
  const add = async (set: 'm4' | 'optics' | 'launcher' | 'negev' | 'mag' | 'red', parts: string[], at?: [number, number, number]): Promise<void> => {
    const g = await arm.set(set);
    const m = mats.gear(g.tex, {}, { uProbe: probe });
    const d = mats.gearDepth();
    for (const p of parts) {
      for (const [mat, to] of [[m, scene], [d, shadows.scene]] as const) {
        const o = new THREE.Mesh(g.geometry[p], mat);
        placePart(o, g.parts[p]!);
        if (at) o.matrix.elements[12]! += at[0], (o.matrix.elements[13]! += at[1]), (o.matrix.elements[14]! += at[2]);
        if (to === shadows.scene) o.layers.enableAll();
        to.add(o);
      }
    }
  };
  if (!hide.includes('gun')) {
    if (gun in BLUE) await add(BLUE[gun]![0] as 'm4', BLUE[gun]![1]);
    else await add('red', RED[gun]!);
    if (gun.startsWith('M4')) {
      await add('m4', ['iron']);
      if (sight !== 'IRON') {
        const rail = (await arm.set('m4')).meta.rail as [number, number];
        await add('optics', [sight], [0, rail[0], rail[1]]);
      }
    }
    if (gun === 'M4_LAUNCHER') await add('launcher', ['frame', 'tube', 'leaf']);
  }
  const a = await arm.arms();
  const shoulder = { aim: { R: [0.12, -0.09, 0.37], L: [-0.2, -0.15, 0.28] }, hip: { R: [0.085, -0.09, 0.38], L: [-0.255, -0.1, 0.28] } }[pose] as Record<Side, [number, number, number]>;
  const info: Record<string, unknown> = { lod: a.meta.lods };
  for (const side of ['R', 'L'] as const) {
    if (hide.includes('arms') || hide.includes(side)) continue;
    const rig = a.rigs[side];
    const p = new ArmPose(rig);
    p.solve(rig.grip(gun === 'M4_LAUNCHER' && side === 'R' ? 'M4' : gun), new THREE.Vector3(...shoulder[side]), side === 'R' ? 20 : 0);
    const bone = { value: p.rows };
    const m = new THREE.Mesh(a.geometry[side], mats.gear(a.tex, { bones: rig.bones }, { uProbe: probe, uBone: bone, uWeave: a.weave }));
    m.frustumCulled = false;
    scene.add(m);
    const s = new THREE.Mesh(a.geometry[side], mats.gearDepth(rig.bones, { uBone: bone }));
    s.frustumCulled = false;
    s.layers.enableAll();
    shadows.scene.add(s);
    info[side] = { elbow: p.ik.elbow, flex: p.ik.flex, side: p.ik.side, roll: p.ik.roll, over: p.ik.over, miss: p.ik.miss, swivel: p.ik.swivel };
  }
  // Background: plain grey, a little lighter behind the subject.
  const back = new THREE.Mesh(new THREE.SphereGeometry(15, 32, 16), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, vertexShader: 'varying vec4 c; void main() { c = projectionMatrix * modelViewMatrix * vec4(position, 1.); gl_Position = c; }', fragmentShader: 'varying vec4 c; void main() { vec2 p = c.xy / c.w; gl_FragColor = vec4(vec3(.46, .47, .48) * (1.05 - .22 * dot(p, p)), 1.); }' }));
  back.renderOrder = -1;
  scene.add(back);
  const at = new THREE.Vector3(...((q.get('at') ?? '0,-.05,-.05').split(',').map(Number) as [number, number, number]));
  const az = (num('az', 60) * Math.PI) / 180;
  const el = (num('el', 12) * Math.PI) / 180;
  const dist = num('dist', 1.5);
  cam.position.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).multiplyScalar(dist).add(at);
  cam.lookAt(at);
  cam.updateMatrixWorld();
  const dpr = devicePixelRatio;
  r.setPixelRatio(dpr);
  r.setSize(innerWidth, innerHeight, false);
  post.resize(innerWidth * dpr, innerHeight * dpr);
  const look = new THREE.Vector3();
  cam.getWorldDirection(look);
  shadows.update(r, new THREE.Vector3(0, -0.05, 0.02), new THREE.Vector3(), sun, 1);
  for (let i = 0; i < 2; i++) {
    r.setRenderTarget(post.hdr);
    r.autoClear = false;
    r.clear();
    r.render(scene, cam);
    post.finish(cam, 0.5, 1, 0);
  }
  w.info = info;
  w.ready = true;
}
main().catch((e: unknown) => {
  w.info = String(e);
  w.ready = true;
  throw e;
});
