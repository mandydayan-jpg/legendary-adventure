import raw from '../../data/arsenal.json' with { type: 'json' };
import boom from '../../data/explosives.json' with { type: 'json' };

/** Weapons and sights by name come from data/arsenal.json, grenades and charges from data/explosives.json. This file adds the balance of the game. */
export type WeaponId = 'NEGEV' | 'MAG' | 'M4' | 'M4_LAUNCHER' | 'AK47' | 'PISTOL' | 'RPG' | 'CARLO';
export type SightId = 'M5' | 'MEPRO_MOR' | 'IRON' | 'ROMEO' | 'AIMPOINT' | 'EOTECH' | 'TRIJICON' | 'BUILT_IN';
export type RoleId = 'NEGEVIST' | 'MAGIST' | 'GRENADIER' | 'MARKSMAN' | 'RIFLEMAN' | 'BREACHER';
export type Side = 'BLUE' | 'RED';

export interface Weapon {
  id: WeaponId;
  name: string;
  caliber: string;
  rounds: number;
  rpm: number;
  weightKg: number;
  /** Damage of a hit in the chest at the muzzle. */
  damage: number;
  /** Muzzle velocity in m/s and drag per metre. */
  v0: number;
  drag: number;
  /** Seconds to reload and spare magazines or belts. */
  reload: number;
  spare: number;
  /** Walking speed with this weapon in m/s. */
  speed: number;
  /** One-sigma spread in radians from the hip and through the sight. */
  hip: number;
  ads: number;
  /** Every round goes where the mark of the sight is, and the first one from the hip to the middle of the cross. */
  steady: boolean;
  /** Rise and sideways turn of the view per shot, in radians. */
  kick: readonly [number, number];
  /** Growth of the spread per shot and its limit. */
  bloom: number;
  bloomMax: number;
  /** Seconds to bring the sight up. */
  raise: number;
  auto: boolean;
  /** Every n-th round leaves a visible trace. */
  tracer: number;
  /** Range in metres at which the opponents like to use it. */
  range: number;
}
export interface Sight {
  id: SightId;
  name: string;
  type: 'REFLEX' | 'TUBE' | 'HOLOGRAPHIC' | 'SCOPE' | 'IRON';
  magnification: number;
  dotMoa: number;
  ringMoa: number;
  /** Factor on the time to bring the weapon up. */
  raise: number;
}
export interface Role {
  id: RoleId;
  name: string;
  weapon: WeaponId;
  sights: readonly SightId[];
}

type Balance = Omit<Weapon, 'id' | 'name' | 'caliber' | 'rounds' | 'rpm' | 'weightKg' | 'steady'>;
const BALANCE: Readonly<Record<WeaponId, Balance>> = {
  M4: { damage: 34, v0: 880, drag: 0.00115, reload: 2.3, spare: 6, speed: 4.35, hip: 0.03, ads: 0, kick: [0.0078, 0.0032], bloom: 0.0009, bloomMax: 0.012, raise: 0.23, auto: true, tracer: 3, range: 60 },
  M4_LAUNCHER: { damage: 34, v0: 880, drag: 0.00115, reload: 2.3, spare: 6, speed: 4.2, hip: 0.031, ads: 0, kick: [0.0072, 0.003], bloom: 0.0009, bloomMax: 0.012, raise: 0.27, auto: true, tracer: 3, range: 60 },
  NEGEV: { damage: 34, v0: 915, drag: 0.00115, reload: 5.6, spare: 3, speed: 3.85, hip: 0.042, ads: 0, kick: [0.0068, 0.0042], bloom: 0.0008, bloomMax: 0.011, raise: 0.38, auto: true, tracer: 4, range: 90 },
  MAG: { damage: 52, v0: 840, drag: 0.0009, reload: 6.8, spare: 3, speed: 3.55, hip: 0.05, ads: 0, kick: [0.0098, 0.0058], bloom: 0.0011, bloomMax: 0.014, raise: 0.46, auto: true, tracer: 4, range: 110 },
  AK47: { damage: 38, v0: 715, drag: 0.00133, reload: 2.7, spare: 5, speed: 4.3, hip: 0.034, ads: 0.0014, kick: [0.0118, 0.0058], bloom: 0.0014, bloomMax: 0.02, raise: 0.27, auto: true, tracer: 4, range: 45 },
  PISTOL: { damage: 27, v0: 360, drag: 0.0021, reload: 1.8, spare: 4, speed: 4.6, hip: 0.026, ads: 0.0028, kick: [0.017, 0.005], bloom: 0.004, bloomMax: 0.02, raise: 0.18, auto: false, tracer: 0, range: 16 },
  CARLO: { damage: 24, v0: 380, drag: 0.0021, reload: 2.8, spare: 5, speed: 4.5, hip: 0.044, ads: 0.006, kick: [0.0105, 0.0075], bloom: 0.0022, bloomMax: 0.03, raise: 0.24, auto: true, tracer: 0, range: 18 },
  RPG: { damage: 0, v0: 115, drag: 0, reload: 4.6, spare: 4, speed: 3.9, hip: 0.03, ads: 0.004, kick: [0.05, 0.02], bloom: 0, bloomMax: 0, raise: 0.5, auto: false, tracer: 0, range: 75 },
};
const RAISE: Partial<Record<SightId, number>> = { TRIJICON: 1.22, AIMPOINT: 1.03, ROMEO: 0.98 };

export const WEAPONS = Object.fromEntries([...raw.blue.weapons, ...raw.red.weapons].map((w) => [w.id, { ...BALANCE[w.id as WeaponId], steady: BALANCE[w.id as WeaponId].ads === 0, id: w.id, name: w.name, caliber: w.caliber, rounds: w.rounds, rpm: w.rpm, weightKg: w.weightKg }])) as Readonly<Record<WeaponId, Weapon>>;
export const SIGHTS = Object.fromEntries(raw.blue.sights.map((s) => {
  const r = (s.reticle ?? {}) as { dotMoa?: number; ringMoa?: number };
  return [s.id, { id: s.id, name: s.name, type: s.type, magnification: s.magnification, dotMoa: r.dotMoa ?? 0, ringMoa: r.ringMoa ?? 0, raise: RAISE[s.id as SightId] ?? 1 }];
})) as Readonly<Record<SightId, Sight>>;
export const ROLES = raw.blue.roles as unknown as readonly Role[];
export const ROLE = Object.fromEntries(ROLES.map((r) => [r.id, r])) as Readonly<Record<RoleId, Role>>;
export const RED_WEAPONS = raw.red.weapons.map((w) => w.id as WeaponId);

export const GRENADES = boom.handGrenades;
export const SHELLS = boom.launcherAmmo;
export const CHARGE = boom.breaching.charge;
/**
 * What fragments of a hand grenade or an explosive 40 mm round do to a body that is not fully behind cover, values of the game.
 * Up to lethalM certain death. From there to the radius in the data file damage, wound, shock and slower steps that fade with the distance. Beyond it nothing.
 */
export const FRAGMENTS = { lethalM: 5, damage: [6, 88], curve: 1.3, woundSec: [5, 14], shockSec: [1.2, 5], slowSec: [2.5, 9], slow: 0.5 } as const;
export type GrenadeId = 'FRAG' | 'SMOKE' | 'STUN';
export type ShellId = 'HE' | 'SMOKE' | 'ILLUM';
export const GRENADE_IDS = GRENADES.map((g) => g.id as GrenadeId);
export const SHELL_IDS = SHELLS.map((g) => g.id as ShellId);
/** 40 mm rounds leave the launcher at this speed. Published value for the M203, see docs. */
export const SHELL_V0 = 76;
export const LAUNCHER_RELOAD = 2.4;
export const G = 9.81;

/** What one fighter carries. */
export interface Kit {
  weapon: WeaponId;
  sight: SightId;
  launcher: boolean;
  charges: number;
}
export function kitOf(role: RoleId, sight?: SightId): Kit {
  const r = ROLE[role];
  return { weapon: r.weapon, sight: sight && r.sights.includes(sight) ? sight : r.sights[0]!, launcher: r.weapon === 'M4_LAUNCHER', charges: boom.breaching.roles.includes(role) ? CHARGE.count : 0 };
}
export const redKit = (weapon: WeaponId): Kit => ({ weapon, sight: 'BUILT_IN', launcher: false, charges: 0 });

/** Drop below the line of the bore and flight time after `range` metres, with the same steps as the simulation. */
export function flight(v0: number, drag: number, range: number, dt = 1 / 30): { drop: number; time: number; speed: number } {
  let x = 0;
  let y = 0;
  let vx = v0;
  let vy = 0;
  for (let t = 0; t < 12; t += dt) {
    const s = Math.sqrt(vx * vx + vy * vy);
    vx -= vx * drag * s * dt;
    vy -= (vy * drag * s + G) * dt;
    const nx = x + vx * dt;
    if (nx >= range) {
      const k = (range - x) / (nx - x);
      return { drop: -(y + vy * dt * k), time: t + dt * k, speed: Math.sqrt(vx * vx + vy * vy) };
    }
    x = nx;
    y += vy * dt;
  }
  return { drop: -y, time: 12, speed: 0 };
}
/** Distance the sights are set to when nothing solid lies behind the mark, and the one the marks of the scope count from. */
export const ZERO_M = 100;
const zeroCache = new Map<WeaponId, number>();
/** Angle of the bore above the line of sight. */
export function zeroAngle(w: WeaponId): number {
  let a = zeroCache.get(w);
  if (a === undefined) zeroCache.set(w, (a = flight(WEAPONS[w].v0, WEAPONS[w].drag, ZERO_M).drop / ZERO_M));
  return a;
}
/** Angle below the aiming point at which a bullet arrives at `range`, used for the marks in the scope. */
export const holdover = (w: WeaponId, range: number): number => flight(WEAPONS[w].v0, WEAPONS[w].drag, range).drop / range - zeroAngle(w);
