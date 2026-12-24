import type { AbilityId, WeaponId } from './units.ts';

// Rate of fire, effective range and suppression come from data/units.json.
// Everything below is game balance and does not describe any real weapon.
export interface WeaponDef {
  damage: number;
  /** Seconds. */
  reload: number;
  /** Spread added per shot and its cap, radians. */
  recoil: number;
  bloomMax: number;
  /** Vertical field of view when aiming, degrees. */
  adsFov: number;
  scope: boolean;
  projectile: boolean;
}

export const WEAPONS: Readonly<Record<WeaponId, WeaponDef>> = {
  CARBINE: { damage: 27, reload: 2.3, recoil: 0.0016, bloomMax: 0.013, adsFov: 42, scope: false, projectile: false },
  LMG: { damage: 24, reload: 5.2, recoil: 0.0015, bloomMax: 0.02, adsFov: 44, scope: false, projectile: false },
  DMR: { damage: 58, reload: 2.8, recoil: 0.004, bloomMax: 0.012, adsFov: 17, scope: true, projectile: false },
  ASSAULT_RIFLE: { damage: 25, reload: 2.5, recoil: 0.0019, bloomMax: 0.016, adsFov: 44, scope: false, projectile: false },
  SNIPER_RIFLE: { damage: 82, reload: 3.4, recoil: 0.006, bloomMax: 0.012, adsFov: 14, scope: true, projectile: false },
  AT_LAUNCHER: { damage: 0, reload: 5.5, recoil: 0.01, bloomMax: 0.02, adsFov: 38, scope: false, projectile: true },
};
export const WEAPON_IDS = Object.keys(WEAPONS) as WeaponId[];

export interface AbilityDef {
  cooldown: number;
  /** Hebrew HUD label. */
  label: string;
}
export const ABILITIES: Readonly<Record<AbilityId, AbilityDef>> = {
  SMOKE: { cooldown: 6, label: 'רימון עשן' },
  DEPLOY: { cooldown: 0.7, label: 'פריסת דו-רגל' },
  MARK: { cooldown: 4, label: 'סימון מטרה' },
  HEAL: { cooldown: 5, label: 'טיפול מהיר' },
  GL40: { cooldown: 3.2, label: 'רימון מטול' },
  FRAG: { cooldown: 4, label: 'רימון רסס' },
  SALVO: { cooldown: 42, label: 'מטח תלול-מסלול' },
};

export type BlastKind = 'FRAG' | 'GL40' | 'AT' | 'MISSILE' | 'HELI_ROCKET' | 'BOMB' | 'ROCKET';
/** Radius in metres and centre damage of each explosion, scaled for play. */
export const BLASTS: Readonly<Record<BlastKind, { r: number; dmg: number; supp: number }>> = {
  FRAG: { r: 6, dmg: 105, supp: 45 },
  GL40: { r: 5.5, dmg: 95, supp: 40 },
  AT: { r: 5, dmg: 130, supp: 55 },
  MISSILE: { r: 6.5, dmg: 170, supp: 60 },
  HELI_ROCKET: { r: 5.5, dmg: 110, supp: 60 },
  BOMB: { r: 14, dmg: 320, supp: 100 },
  ROCKET: { r: 6.5, dmg: 110, supp: 65 },
};
export const BLAST_KINDS = Object.keys(BLASTS) as BlastKind[];
