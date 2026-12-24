import type { CollisionWorld } from './collision.ts';
import { clamp } from './math.ts';
import type { Profile } from './units.ts';
import { ABILITIES, WEAPONS } from './weapons.ts';

export const TICK_RATE = 30;
export const DT = 1 / TICK_RATE;

export const BTN = { FIRE: 1, ADS: 2, SPRINT: 4, CROUCH: 8, RELOAD: 16, USE: 32, SEAL: 64, ABILITY: 128 } as const;
export const BTN_ALL = 255;

/** One simulation step of player intent. Everything a client may influence directly is in here. */
export interface Input {
  seq: number;
  /** Strafe and forward, each in [-1, 1]. */
  mx: number;
  mz: number;
  /** View yaw drives movement, aim yaw/pitch (from the eye) drive shots. */
  yaw: number;
  ay: number;
  ap: number;
  b: number;
  /** Server tick the client was looking at, for lag compensation. */
  vt: number;
}
export const idleInput = (yaw = 0): Input => ({ seq: 0, mx: 0, mz: 0, yaw, ay: yaw, ap: 0, b: 0, vt: 0 });

/** State the owning client predicts. The server runs the same step and stays authoritative. */
export interface Core {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  vy: number;
  /** 0 = surface, 1 = tunnels. */
  layer: 0 | 1;
  crouch: 0 | 1;
  sprint: 0 | 1;
  ads: 0 | 1;
  deployed: 0 | 1;
  stamina: number;
  ammo: number;
  reserve: number;
  reloadT: number;
  fireT: number;
  bloom: number;
  abilityT: number;
  /** Remaining uses, -1 = unlimited. */
  abilityN: number;
  prevB: number;
}
export const makeCore = (p: Profile, x: number, y: number, z: number): Core => ({
  x, y, z, vx: 0, vz: 0, vy: 0, layer: 0, crouch: 0, sprint: 0, ads: 0, deployed: 0, stamina: 100, ammo: p.magazine,
  reserve: p.magazine * p.reserveMags, reloadT: 0, fireT: 0, bloom: 0, abilityT: 0, abilityN: p.abilityCount ?? -1, prevB: 0,
});

/** Server-driven conditions that influence prediction. */
export interface Mods {
  /** Standing units act, downed units only wait. */
  able: boolean;
  suppression: number;
}

export const OUT = { FIRED: 1, ABILITY: 2, RELOAD: 4, HARD_LANDING: 8 } as const;

export const RADIUS = 0.34;
export const bodyHeight = (crouch: number): number => (crouch ? 1.15 : 1.76);
export const eyeHeight = (crouch: number): number => (crouch ? 1.02 : 1.6);

export function stepCore(c: Core, i: Input, p: Profile, m: Mods, coll: CollisionWorld): number {
  const w = WEAPONS[p.weapon];
  const pressed = i.b & ~c.prevB;
  c.prevB = i.b;
  let out = 0;

  if (!m.able) {
    c.vx = c.vz = 0;
    c.sprint = c.ads = c.deployed = 0;
    c.reloadT = 0;
    return settle(c, coll);
  }

  let mx = clamp(i.mx, -1, 1);
  let mz = clamp(i.mz, -1, 1);
  const len = Math.sqrt(mx * mx + mz * mz);
  if (len > 1) {
    mx /= len;
    mz /= len;
  }
  c.crouch = i.b & BTN.CROUCH ? 1 : 0;
  c.ads = i.b & BTN.ADS && c.reloadT <= 0 ? 1 : 0;
  const wantSprint = (i.b & BTN.SPRINT) !== 0 && mz > 0.5 && !c.crouch && !c.ads && !c.deployed && m.suppression < 75 && !(i.b & BTN.FIRE);
  c.sprint = wantSprint && c.stamina > (c.sprint ? 0 : 15) ? 1 : 0;
  c.stamina = clamp(c.stamina + (c.sprint ? -(7 + p.weightKg * 0.23) : 13) * DT, 0, 100);

  let speed = p.speed * (c.sprint ? 1.5 : c.crouch ? 0.52 : c.ads ? 0.55 : 1) * (1 - 0.35 * (m.suppression / 100));
  if (c.deployed) speed = 0;
  if (mz < 0) speed *= 0.8;
  const s = Math.sin(i.yaw);
  const k = Math.cos(i.yaw);
  const tx = (k * mx - s * mz) * speed;
  const tz = (-s * mx - k * mz) * speed;
  const a = Math.min(1, 13 * DT);
  c.vx += (tx - c.vx) * a;
  c.vz += (tz - c.vz) * a;
  if (len < 0.05 && c.vx * c.vx + c.vz * c.vz < 0.01) c.vx = c.vz = 0;
  if (c.vx || c.vz) {
    const px = c.x;
    const pz = c.z;
    coll.move(c, c.vx * DT, c.vz * DT, RADIUS, bodyHeight(c.crouch));
    // Walls take away the blocked part of the velocity.
    c.vx = clamp((c.x - px) / DT, -Math.abs(c.vx), Math.abs(c.vx));
    c.vz = clamp((c.z - pz) / DT, -Math.abs(c.vz), Math.abs(c.vz));
  }
  out |= settle(c, coll);

  c.fireT = Math.max(c.fireT - DT, -DT);
  c.abilityT = Math.max(0, c.abilityT - DT);
  c.bloom = Math.max(0, c.bloom - (0.006 + c.bloom * 2.2) * DT);
  if (c.reloadT > 0) {
    c.reloadT -= DT;
    if (c.reloadT <= 0) {
      c.reloadT = 0;
      const take = Math.min(p.magazine - c.ammo, c.reserve);
      c.ammo += take;
      c.reserve -= take;
    }
  } else if (c.reserve > 0 && c.ammo < p.magazine && (pressed & BTN.RELOAD || (c.ammo === 0 && c.fireT <= 0))) {
    c.reloadT = w.reload;
    out |= OUT.RELOAD;
  }
  if (i.b & BTN.FIRE && c.fireT <= 0 && c.reloadT <= 0 && c.ammo > 0) {
    c.ammo--;
    c.fireT += 60 / p.rpm;
    c.bloom = Math.min(w.bloomMax, c.bloom + w.recoil * (c.deployed ? 0.25 : 1));
    out |= OUT.FIRED;
  }
  if (pressed & BTN.ABILITY && c.abilityT <= 0 && c.abilityN !== 0) {
    c.abilityT = ABILITIES[p.ability].cooldown;
    if (p.ability === 'DEPLOY') c.deployed = c.deployed ? 0 : 1;
    else {
      if (c.abilityN > 0) c.abilityN--;
      out |= OUT.ABILITY;
    }
  }
  return out;
}

/** Gravity and stepping onto surfaces. */
function settle(c: Core, coll: CollisionWorld): number {
  const g = coll.ground(c.x, c.y, c.z);
  if (c.y > g + 0.02) {
    c.vy -= 15 * DT;
    c.y += c.vy * DT;
    if (c.y > g) return 0;
    const hard = c.vy < -10.5;
    c.y = g;
    c.vy = 0;
    return hard ? OUT.HARD_LANDING : 0;
  }
  c.y = g;
  c.vy = 0;
  return 0;
}

/** One-sigma angular dispersion. The base term makes 0.3 m of spread at the profile's effective range. */
export function spreadOf(c: Core, p: Profile, suppression: number): number {
  const v = Math.min(1, Math.sqrt(c.vx * c.vx + c.vz * c.vz) / 4);
  let k = c.ads ? 1 : c.deployed ? 1.6 : 5;
  k *= 1 + v * 2.2;
  if (c.crouch) k *= 0.7;
  if (c.deployed) k *= 0.6;
  k *= 1 + (suppression / 100) * 2.4;
  return (0.3 / p.range) * k + c.bloom;
}
