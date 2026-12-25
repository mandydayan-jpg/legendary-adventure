import type { RoleId, SightId, WeaponId } from '../shared/arsenal.ts';
import { ROLE } from '../shared/arsenal.ts';
import type { OutfitId } from '../shared/outfits.ts';
import { OUTFIT_IDS } from '../shared/outfits.ts';
import type { Weather } from '../shared/sky.ts';
import { WEATHERS } from '../shared/sky.ts';

export interface Settings {
  role: RoleId;
  /** Last sight of every role. */
  sights: Partial<Record<RoleId, SightId>>;
  hour: number;
  weather: Weather;
  foes: number;
  foeWeapon: WeaponId | 'MIX';
  foeOutfit: OutfitId;
  /** Drawing quality, auto = guess from the device and correct by measured time per frame. */
  quality: 'auto' | '0' | '1' | '2';
  sensitivity: number;
  volume: number;
  fov: number;
  sway: boolean;
  /** Key for everything that is done by hand: doors, vehicles, charges. */
  useKey: 'E' | 'F';
}
export const DEFAULTS: Settings = { role: 'RIFLEMAN', sights: { RIFLEMAN: 'EOTECH', BREACHER: 'ROMEO' }, hour: 15.5, weather: 'CLEAR', foes: 6, foeWeapon: 'MIX', foeOutfit: 'URBAN_ASSAULT', quality: 'auto', sensitivity: 1, volume: 0.8, fov: 57, sway: true, useKey: 'E' };
const KEY = 'kav-maga/settings/1';

const inRange = (v: unknown, a: number, b: number, d: number): number => (typeof v === 'number' && v >= a && v <= b ? v : d);
/** Stored choices of this device. Broken or missing storage only means the standard choices. */
export function loadSettings(): Settings {
  let s: Partial<Settings> = {};
  try {
    s = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
  } catch {
    s = {};
  }
  const d = DEFAULTS;
  return {
    role: s.role && ROLE[s.role] ? s.role : d.role, sights: { ...d.sights, ...(s.sights ?? {}) }, hour: inRange(s.hour, 0, 24, d.hour), weather: WEATHERS.includes(s.weather as Weather) ? s.weather! : d.weather,
    foes: inRange(s.foes, 0, 18, d.foes), foeWeapon: ['MIX', 'AK47', 'PISTOL', 'RPG', 'CARLO'].includes(s.foeWeapon ?? '') ? s.foeWeapon! : d.foeWeapon, foeOutfit: OUTFIT_IDS.includes(s.foeOutfit!) ? s.foeOutfit! : d.foeOutfit,
    quality: ['auto', '0', '1', '2'].includes(s.quality ?? '') ? s.quality! : d.quality, sensitivity: inRange(s.sensitivity, 0.2, 3, d.sensitivity), volume: inRange(s.volume, 0, 1, d.volume), fov: inRange(s.fov, 45, 75, d.fov), sway: s.sway !== false, useKey: s.useKey === 'F' ? 'F' : 'E',
  };
}
export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Private windows and embedded pages may refuse storage. The choices then last until the page is closed.
  }
}
