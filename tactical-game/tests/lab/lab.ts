// Viewer for the level, used for screenshots: ?cam=x,y,z,yaw,pitch&hour=15.5&wx=CLEAR&wet=0&tier=2&fov=65
// Vehicles: &car=pickup:x,z,degrees,PAINT,dust,steer;... and &old=1 for those of the first village
// In the first vehicle: &drive=yaw,pitch of the driver's view, degrees to the left and up &eye=x,y,z shifts his eye &hands=0 without him &wheel=degrees to the left &door=degrees
//   &speed=km/h&rpm=&gear=P|R|N|D&lamps=low,door,...&dome=0..1&near=metres
// With a weapon in the hands: &gun=M4&sight=EOTECH&ads=0..1&walk=0..1
import '@fontsource/ibm-plex-sans-hebrew/latin-500.css';
import '@fontsource/ibm-plex-sans-hebrew/latin-600.css';
import '@fontsource/ibm-plex-sans-hebrew/latin-700.css';
import * as THREE from 'three';
import { Armoury } from '../../src/client/render/armoury.ts';
import { Loader } from '../../src/client/render/assets.ts';
import type { PaintName } from '../../src/client/render/cars.ts';
import { Cars, OLD_VEHICLES } from '../../src/client/render/cars.ts';
import type { Cockpit } from '../../src/client/render/cockpit.ts';
import { Cabins } from '../../src/client/render/cockpit.ts';
import type { Gear } from '../../src/client/render/dials.ts';
import { plan } from '../../src/client/render/dials.ts';
import { Driver, driverEye, loadBody } from '../../src/client/render/driver.ts';
import { Engine } from '../../src/client/render/engine.ts';
import type { Tier } from '../../src/client/render/quality.ts';
import { QUALITY } from '../../src/client/render/quality.ts';
import { ViewModel } from '../../src/client/render/viewmodel.ts';
import type { SightId, WeaponId } from '../../src/shared/arsenal.ts';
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
e.load('/assets/level/', () => {}, village.outside, q.has('old') ? [] : OLD_VEHICLES).then(async () => {
  e.resize(innerWidth, innerHeight, devicePixelRatio);
  e.warm(x, z);
  const cars = new Cars(e, new Loader('/assets/cars/'), (a, b) => village.terrain.at(a, b));
  for (const t of (q.get('car') ?? '').split(';').filter(Boolean)) {
    const [model, rest] = t.split(':') as [string, string];
    const [cx, cz, deg, paint, dust, steer] = rest.split(',');
    await cars.add({ model, x: Number(cx), z: Number(cz), yaw: (Number(deg) * Math.PI) / 180, paint: (paint || 'WHITE') as PaintName, dust: Number(dust || 1), steer: Number(steer || 0) });
  }
  let cab: Cockpit | null = null;
  let driver: Driver | null = null;
  const drive = q.get('drive')?.split(',').map(Number);
  if (drive || q.has('cab')) {
    const car = cars.list[0]!;
    cab = await new Cabins(e, new Loader('/assets/cars/'), plan(village, 1024, 150), 150).build(car);
    car.simple = false;
    car.open = (num('door', 0) * Math.PI) / 180;
    cab.openDoor(car.open);
    cab.steer((num('wheel', 0) * Math.PI) / 180);
    if (num('hands', 1)) driver = new Driver(e, cab, await new Armoury(e.r, new Loader('/assets/guns/'), e.q.tier < 2, 8).arms(), await loadBody(e, new Loader('/assets/cars/')));
    cab.dome = num('dome', 0);
    const heading = (-car.o.yaw * 180) / Math.PI;
    cab.readings = { ...cab.readings, hour: e.hour, heading, speed: num('speed', 0), rpm: num('rpm', 780), gear: (q.get('gear') ?? 'P') as Gear, lamps: Object.fromEntries((q.get('lamps') ?? 'brake').split(',').map((n) => [n, true])) };
    if (drive) {
      const [dx, dy, dz] = (q.get('eye') ?? '0,0,0').split(',').map(Number) as [number, number, number];
      driverEye(cab.meta, (drive[0]! * Math.PI) / 180, (drive[1]! * Math.PI) / 180, e.camera.position);
      e.camera.position.add(new THREE.Vector3(dx, dy, dz)).applyMatrix4(car.group.matrixWorld);
      const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler((drive[1]! * Math.PI) / 180, (drive[0]! * Math.PI) / 180, 0, 'YXZ'));
      e.camera.quaternion.setFromRotationMatrix(car.group.matrixWorld).multiply(turn);
      e.camera.near = num('near', 0.035);
    }
  }
  let view: ViewModel | null = null;
  const gun = q.get('gun') as WeaponId | null;
  if (gun) {
    view = new ViewModel(e, new Armoury(e.r, new Loader('/assets/guns/'), e.q.tier < 2, 8));
    view.still = !q.has('walk');
    await view.equip({ weapon: gun, sight: (q.get('sight') ?? (gun === 'M4' ? 'EOTECH' : gun === 'M4_LAUNCHER' ? 'IRON' : 'BUILT_IN')) as SightId, launcher: gun === 'M4_LAUNCHER', charges: 0 });
  }
  // Try out another hold: &hip=x,y,z,up,left,roll&vfov=50
  const hip = q.get('hip')?.split(',').map(Number);
  if (view && hip) {
    view.hold = { ...view.hold, hip: { p: [hip[0]!, hip[1]!, hip[2]!], r: [hip[3]!, hip[4]!, hip[5]!] } };
    view.hipFov = num('vfov', view.hipFov);
    view.setPoses();
  }
  const t1 = performance.now();
  const ads = num('ads', 0);
  for (let i = 0; i < 4; i++) {
    // The first pictures only let the eye adapt, a small size is enough for that.
    e.resize(innerWidth, innerHeight, i < 3 ? devicePixelRatio * 0.3 : devicePixelRatio);
    if (view) {
      const walk = num('walk', 0);
      e.camera.fov = view.fov(num('fov', 57), ads);
      e.camera.updateProjectionMatrix();
      e.post.fx.ads = ads;
      view.update(i < 3 ? 0.5 : 0.016, { ads, sprint: num('sprint', 0) > 0, crouch: false, air: false, speed: walk * 4.2, turnX: 0, turnY: 0, suppression: 0 });
    }
    cars.update();
    cab?.update(0.5);
    driver?.update();
    e.render(0.5);
  }
  // Read at once, the browser takes ten seconds for a picture of the page when it draws in software.
  if (q.has('png')) Object.assign(window, { png: e.r.domElement.toDataURL('image/png') });
  Object.assign(window, { engine: e, view, cab, cars });
  w.info = { ...e.stats, load: Math.round(t1 - t0), draw: Math.round(performance.now() - t1), mem: e.r.info.memory };
  w.ready = true;
}).catch((err: unknown) => {
  w.info = String(err);
  w.ready = true;
  throw err;
});
