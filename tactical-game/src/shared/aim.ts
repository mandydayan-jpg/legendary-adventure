import type { Kit, WeaponId } from './arsenal.ts';
import { G } from './arsenal.ts';
import type { Core } from './core.ts';
import { DT } from './core.ts';
import { lerp } from './math.ts';

/** Place of an eye and the direction it looks in. */
export interface Gaze {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
}
export const gaze = (): Gaze => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0 });

/** Eye of a fighter. The angles are only what recoil and shaking hands add to the direction of the mouse. */
export function gazeOf(c: Core, out: Gaze): Gaze {
  out.x = c.x;
  out.y = c.y + c.tall + c.sink;
  out.z = c.z;
  out.yaw = c.ky + c.wy;
  out.pitch = c.kp + c.wp;
  return out;
}
/** The picture shows moments between two steps, and rounds leave at such a moment too. Both use this, so the camera and the path of a round start at the same point. */
export function between(a: Gaze, b: Gaze, k: number, out: Gaze): Gaze {
  out.x = lerp(a.x, b.x, k);
  out.y = lerp(a.y, b.y, k);
  out.z = lerp(a.z, b.z, k);
  out.yaw = lerp(a.yaw, b.yaw, k);
  out.pitch = lerp(a.pitch, b.pitch, k);
  return out;
}

type V3 = readonly [number, number, number];
/** Muzzle as seen from the eye in metres: to the right, up and forward. A test compares these places with the models in the hands. */
const HIP: Readonly<Partial<Record<WeaponId, V3>>> = { M4: [0.052, -0.106, 0.927], M4_LAUNCHER: [0.054, -0.11, 0.927], NEGEV: [0.054, -0.1265, 1.042], MAG: [0.0506, -0.134, 1.214] };
/** The same through the sights of the weapon itself, through an optic on the rail and through the scope. */
const SIGHTED: Readonly<Partial<Record<WeaponId, V3>>> = { M4: [0, -0.068, 0.648], M4_LAUNCHER: [0, -0.068, 0.648], NEGEV: [0, -0.075, 0.869], MAG: [0, -0.086, 1.038] };
const OPTIC: V3 = [0, -0.0725, 0.748];
const SCOPE: V3 = [0, -0.0725, 0.632];
/** The launcher hangs this far below the barrel. */
export const TUBE_M = 0.065;
/** Something this close can stand in the way of the barrel although the eye looks past it. */
export const BARREL_M = 2.6;

export function muzzle(k: Kit, ads: number): [number, number, number] | null {
  const hip = HIP[k.weapon];
  if (!hip) return null;
  const aim = k.sight === 'TRIJICON' ? SCOPE : k.sight === 'IRON' || k.sight === 'BUILT_IN' ? SIGHTED[k.weapon]! : OPTIC;
  const t = ads * ads * (3 - 2 * ads);
  return [lerp(hip[0], aim[0], t), lerp(hip[1], aim[1], t), lerp(hip[2], aim[2], t)];
}

/** Height above the line of sight at which a round is `d` metres along it. The line rises by `pitch`, the bore by `a`. NaN when it never gets there. */
function above(v0: number, drag: number, a: number, pitch: number, d: number, ticks: number): number {
  const c = Math.cos(pitch);
  const s = Math.sin(pitch);
  let vx = v0 * Math.cos(a);
  let vy = v0 * Math.sin(a);
  let along = 0;
  let high = 0;
  for (let i = 0; i < ticks; i++) {
    const loss = 1 - drag * Math.sqrt(vx * vx + vy * vy) * DT;
    vx *= loss;
    vy = vy * loss - G * DT;
    const go = (vx * c + vy * s) * DT;
    const up = (vy * c - vx * s) * DT;
    if (go <= 0) return Number.NaN;
    if (along + go >= d) return high + (up * (d - along)) / go;
    along += go;
    high += up;
  }
  return Number.NaN;
}
/**
 * Angle of the bore with which a round goes exactly through the point that lies `d` metres away on a line of sight that rises by `pitch`.
 * Calculated with the steps of the flight itself. NaN when the point is out of reach.
 */
export function lay(v0: number, drag: number, pitch: number, d: number, ticks: number): number {
  let a = pitch;
  for (let i = 0; i < 40; i++) {
    const e = above(v0, drag, a, pitch, d, ticks);
    if (Number.isNaN(e)) return a > pitch ? Number.NaN : e;
    a -= e / d;
    if (Math.abs(e) < 1e-7) return a;
  }
  return Number.NaN;
}
