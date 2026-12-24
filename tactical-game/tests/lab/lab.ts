// Viewer for the level, used for screenshots: ?cam=x,y,z,yaw,pitch&hour=15.5&wx=CLEAR&wet=0&tier=2&fov=65
import { Engine } from '../../src/client/render/engine.ts';
import type { Tier } from '../../src/client/render/quality.ts';
import { QUALITY } from '../../src/client/render/quality.ts';
import type { Weather } from '../../src/shared/sky.ts';
import { generateVillage } from '../../src/shared/village.ts';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number): number => Number(q.get(k) ?? d);
const e = new Engine(document.getElementById('c') as HTMLCanvasElement, QUALITY[num('tier', 2) as Tier]);
const [x, y, z, yaw, pitch] = (q.get('cam') ?? '0,1.7,60,0,0').split(',').map(Number) as [number, number, number, number, number];
e.hour = num('hour', 15.5);
e.weather = (q.get('wx') ?? 'CLEAR') as Weather;
e.wet = num('wet', 0);
e.rain = num('rain', 0);
e.camera.rotation.order = 'YXZ';
e.camera.position.set(x, y, z);
e.camera.rotation.set((pitch * Math.PI) / 180, (yaw * Math.PI) / 180, 0);
e.camera.fov = num('fov', 65);
const w = window as unknown as { ready: boolean; info: unknown };
const t0 = performance.now();
const village = generateVillage();
e.camera.position.y = y + village.terrain.at(x, z);
e.load('/assets/level/', () => {}, village.outside).then(() => {
  e.resize(innerWidth, innerHeight, devicePixelRatio);
  e.warm(x, z);
  const t1 = performance.now();
  for (let i = 0; i < 3; i++) e.render(0.5);
  (window as unknown as { engine: Engine }).engine = e;
  w.info = { ...e.stats, load: Math.round(t1 - t0), draw: Math.round(performance.now() - t1), mem: e.r.info.memory };
  w.ready = true;
}).catch((err: unknown) => {
  w.info = String(err);
  w.ready = true;
  throw err;
});
