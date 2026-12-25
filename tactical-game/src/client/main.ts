import '@fontsource/ibm-plex-sans-hebrew/hebrew-400.css';
import '@fontsource/ibm-plex-sans-hebrew/hebrew-500.css';
import '@fontsource/ibm-plex-sans-hebrew/hebrew-600.css';
import '@fontsource/ibm-plex-sans-hebrew/hebrew-700.css';
import '@fontsource/ibm-plex-sans-hebrew/latin-400.css';
import '@fontsource/ibm-plex-sans-hebrew/latin-500.css';
import '@fontsource/ibm-plex-sans-hebrew/latin-600.css';
import '@fontsource/ibm-plex-sans-hebrew/latin-700.css';
import './ui/style.css';
import { kitOf } from '../shared/arsenal.ts';
import { START } from '../shared/outskirts.ts';
import type { Vehicle } from '../shared/village.ts';
import { generateVillage } from '../shared/village.ts';
import { Controls } from './input.ts';
import { Bank } from './mixer.ts';
import { Play, rememberedTier } from './play.ts';
import { Armoury } from './render/armoury.ts';
import { Loader } from './render/assets.ts';
import type { PaintName } from './render/cars.ts';
import { Cars, OLD_VEHICLES } from './render/cars.ts';
import { Engine } from './render/engine.ts';
import type { Tier } from './render/quality.ts';
import { deviceInfo, guessTier, QUALITY } from './render/quality.ts';
import { ViewModel } from './render/viewmodel.ts';
import type { Settings } from './settings.ts';
import { loadSettings } from './settings.ts';
import { h, text } from './ui/dom.ts';

const root = document.getElementById('game')!;
const cover = root.querySelector<HTMLElement>('.load')!;
const line = cover.querySelector('p')!;
const bar = cover.querySelector<HTMLElement>('.meter i')!;

/** Colours of the vehicles in the streets. Mostly white and grey, as in every village. */
const STREET: readonly PaintName[] = ['WHITE', 'SAND', 'WHITE', 'SILVER', 'GRAPHITE', 'WHITE', 'BLUE', 'SILVER', 'RED', 'WHITE', 'BLACK'];
export function lookOf(v: Vehicle): { paint: PaintName; dust: number } {
  const n = Math.floor(v.look * 997);
  return { paint: v.id === 0 ? 'WHITE' : STREET[n % STREET.length]!, dust: 0.7 + ((n * 7) % 100) / 180 };
}

/** Lets the browser draw once before the next long piece of work. */
const breathe = (): Promise<void> => new Promise((done) => requestAnimationFrame(() => setTimeout(done)));

function fail(what: string, detail = ''): void {
  cover.classList.remove('done');
  cover.classList.add('fail');
  root.append(cover);
  text(line, what);
  cover.querySelector('.meter')?.remove();
  cover.querySelector('small')?.remove();
  cover.querySelector('button')?.remove();
  if (detail) cover.append(h('small', { dir: 'ltr' }, detail));
  cover.append(h('button.primary', { type: 'button', onclick: () => location.reload() }, 'טעינה מחדש'));
}

function pickTier(s: Settings, gpu: string): Tier {
  const asked = new URLSearchParams(location.search).get('tier') ?? (s.quality === 'auto' ? null : s.quality);
  if (asked === '0' || asked === '1' || asked === '2') return Number(asked) as Tier;
  const guess = guessTier({ ...device, gpu });
  const known = rememberedTier();
  return known === null ? guess : (Math.min(guess, known) as Tier);
}

const device = deviceInfo();
async function boot(): Promise<void> {
  if (!device.gpu) {
    fail('הדפדפן הזה לא מציג גרפיקה תלת-ממדית (WebGL 2). כדאי לעדכן את הדפדפן, או לבדוק בהגדרות שלו שהאצת החומרה פועלת.');
    return;
  }
  const settings = loadSettings();
  const tier = pickTier(settings, device.gpu);
  const q = QUALITY[tier];
  const small = tier < 2;
  // One bar for all files. The sizes are those of the files for this quality.
  const want = [small ? 11.5e6 : 26e6, small ? 1.1e6 : 2.9e6, small ? 1.7e6 : 1.95e6, small ? 0.2e6 : 0.6e6, 2.5e6];
  const got = want.map(() => 0);
  const count = (i: number) => (_: number, bytes: number): void => {
    got[i] = Math.min(bytes, want[i]!);
    const all = got.reduce((a, b) => a + b, 0);
    bar.style.transform = `scaleX(${Math.min(1, all / want.reduce((a, b) => a + b, 0))})`;
    text(line, `טוען את הכפר, ${(all / 1e6).toFixed(0)} מתוך ${(want.reduce((a, b) => a + b, 0) / 1e6).toFixed(0)} MB`);
  };
  await breathe();
  const village = generateVillage();
  await breathe();
  const engine = new Engine(document.getElementById('view') as HTMLCanvasElement, q);
  engine.hour = settings.hour;
  engine.weather = settings.weather;
  engine.r.domElement.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    play?.stop();
    fail('המכשיר עצר את הגרפיקה, בדרך כלל כי נגמר לו הזיכרון. טעינה מחדש ממשיכה מהתפריט.');
  });
  const store = new Armoury(engine.r, new Loader('assets/guns/', count(1)), small, 8);
  const carFiles = new Loader('assets/cars/', count(2));
  const view = new ViewModel(engine, store);
  const cars = new Cars(engine, carFiles, (x, z) => village.terrain.at(x, z));
  const bank = new Bank();
  // The browser decodes the sounds while the rest is still being prepared. Without them the game goes on, only silent.
  const heard = bank.load(new Loader('assets/sound/', count(4)), device.touch && small ? 32000 : 48000).catch((err: unknown) => (bank.problem = String(err)));
  let play: Play | null = null;
  await Promise.all([engine.load('assets/level/', count(0), village.outside, OLD_VEHICLES), view.equip(kitOf(settings.role, settings.sights[settings.role])), engine.air.load(engine.r, new Loader('assets/fx/', count(3)), small)]);
  text(line, 'מכין את השטח');
  for (const v of village.vehicles) {
    await cars.add({ model: 'pickup', x: v.x, z: v.z, yaw: v.r * Math.PI * 0.5, ...lookOf(v) });
    if (v.id % 6 === 5) await breathe();
  }
  play = new Play({ root, engine, village, view, cars, store, carFiles, bank, settings, controls: new Controls(root, device.touch), gpu: device.gpu });
  Object.assign(window, { kav: play });
  play.resize();
  engine.warm(START.x, START.z);
  await store.set('gear');
  await breathe();
  play.prime(true);
  play.start();
  // The vehicle beside the start is the first one that somebody gets into.
  const cabin = play.seat.prepare(0);
  // The first pictures build the shaders and let the eye adapt, so they stay behind the cover.
  for (let i = 0; i < 6; i++) {
    await breathe();
    if (i === 2) play.prime(false);
  }
  engine.cut();
  // Nobody waits forever for these two, they may still arrive during the game.
  await Promise.race([Promise.all([heard, cabin]), new Promise((done) => setTimeout(done, 8000))]);
  await breathe();
  bar.style.transform = 'scaleX(1)';
  cover.classList.add('done');
  setTimeout(() => cover.classList.contains('done') && cover.remove(), 700);
}

boot().catch((err: unknown) => {
  console.error(err);
  fail('הטעינה נעצרה. כדאי לבדוק את החיבור לרשת ולנסות שוב.', String(err));
});
