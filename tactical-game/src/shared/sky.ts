import { clamp, lerp } from './math.ts';

/** Weather states. They change light, shadows, sound, sight and the grip of vehicles. */
export const WEATHERS = ['CLEAR', 'DUST', 'RAIN'] as const;
export type Weather = (typeof WEATHERS)[number];

const LAT = (31.5 * Math.PI) / 180;
/** Hours of the four baked bounce light sets, see tools/scene.py. */
export const LIGHT_KEYS = [7.5, 10.5, 13.5, 16.5] as const;

/** Direction to the sun around the equinox at 31.5 degrees north: x east, y up, z south. Same formula as tools/scene.py. */
export function sunDir(hour: number): [number, number, number] {
  const h = ((hour - 12) * Math.PI) / 12;
  return [-Math.sin(h), Math.cos(LAT) * Math.cos(h), Math.sin(LAT) * Math.cos(h)];
}
export const sunElevation = (hour: number): number => (Math.asin(clamp(sunDir(hour)[1], -1, 1)) * 180) / Math.PI;

/** 0 in daylight, 1 in full night. */
export function darkness(hour: number, weather: Weather): number {
  const e = sunElevation(hour);
  const d = clamp((4 - e) / 12, 0, 1);
  return weather === 'CLEAR' ? d : Math.min(1, d + 0.06);
}

/** Range at which an unlit standing person can still be made out, as a share of the daylight range. */
export function sightFactor(hour: number, weather: Weather): number {
  return lerp(1, 0.42, darkness(hour, weather)) * (weather === 'DUST' ? 0.72 : weather === 'RAIN' ? 0.85 : 1);
}

export const wrapHour = (h: number): number => ((h % 24) + 24) % 24;
