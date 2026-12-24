import data from '../../data/units.json' with { type: 'json' };

export type Faction = 0 | 1;
export const BLUE: Faction = 0;
export const RED: Faction = 1;

export type InfantryRole =
  | 'SQUAD_COMMANDER' | 'LMG_GUNNER' | 'MARKSMAN' | 'MEDIC' | 'GRENADIER' | 'RADIO_OPERATOR' | 'POINT_FIGHTER'
  | 'AT_CELL' | 'SNIPER' | 'SPOTTER' | 'TUNNEL_FIGHTER' | 'ROCKET_TEAM';
export type AirRole = 'RECON_STRIKE_UAV' | 'ATTACK_HELICOPTER' | 'ASSAULT_HELICOPTER' | 'CAS_JET';
export type WeaponId = 'CARBINE' | 'LMG' | 'DMR' | 'ASSAULT_RIFLE' | 'SNIPER_RIFLE' | 'AT_LAUNCHER';
export type AbilityId = 'SMOKE' | 'DEPLOY' | 'MARK' | 'HEAL' | 'GL40' | 'FRAG' | 'SALVO';

export interface Emblem {
  svgPath: string;
  sourceType: string;
  verificationStatus: string;
  licenseNote: string;
  sidc: string;
}
interface ProfileBase {
  /** Position in units.json, used as a compact network id. */
  index: number;
  id: string;
  faction: Faction;
  branch: string;
  callsign: string;
  displayName: string;
  emblem: Emblem;
  tacticalBehavior: string;
  initialStatus: string;
  initialOrder: string;
  gear: string;
  dataOrigin: 'USER_SPEC' | 'GAME_BALANCE';
}
export interface Profile extends ProfileBase {
  kind: 'INFANTRY';
  role: InfantryRole;
  weightKg: number;
  range: number;
  rpm: number;
  suppressionPower: number;
  speed: number;
  weapon: WeaponId;
  magazine: number;
  reserveMags: number;
  ability: AbilityId;
  /** null = unlimited, gated by cooldown only. */
  abilityCount: number | null;
}
export interface AirProfile extends ProfileBase {
  kind: 'AIR';
  role: AirRole;
  range: number;
  responseTime: number;
  cooldown: number;
  ammo: number;
  payload: string;
}

type RawUnit = (typeof data.units)[number];
const num = (o: object, k: string): number => {
  const v = (o as Record<string, unknown>)[k];
  if (typeof v !== 'number') throw new Error(`units.json: missing numeric field ${k}`);
  return v;
};

function base(u: RawUnit, index: number): ProfileBase {
  return {
    index,
    id: u.id,
    faction: u.faction === 'BLUE_IDF' ? BLUE : RED,
    branch: u.branch,
    callsign: u.callsign,
    displayName: u.displayName,
    emblem: u.emblem,
    tacticalBehavior: u.tacticalBehavior,
    initialStatus: u.state.status,
    initialOrder: u.state.activeOrder,
    gear: u.loadout.gear,
    dataOrigin: u.dataOrigin as ProfileBase['dataOrigin'],
  };
}

export const PROFILES: readonly (Profile | AirProfile)[] = data.units.map((u, i) => {
  if (u.branch === 'AIR_FORCE') {
    return {
      ...base(u, i),
      kind: 'AIR',
      role: u.role as AirRole,
      range: num(u.stats, 'effectiveRangeM'),
      responseTime: num(u.stats, 'responseTimeSec'),
      cooldown: num(u.stats, 'cooldownSec'),
      ammo: num(u.stats, 'ammoCount'),
      payload: 'payload' in u.loadout ? String(u.loadout.payload) : '',
    } satisfies AirProfile;
  }
  const l = u.loadout as { primary: WeaponId; magazine: number; reserveMags: number; ability: AbilityId; abilityCount: number | null };
  return {
    ...base(u, i),
    kind: 'INFANTRY',
    role: u.role as InfantryRole,
    weightKg: num(u.stats, 'weightKg'),
    range: num(u.stats, 'effectiveRangeM'),
    rpm: num(u.stats, 'fireRateRpm'),
    suppressionPower: num(u.stats, 'suppressionPower'),
    speed: num(u.stats, 'moveSpeedMps'),
    weapon: l.primary,
    magazine: l.magazine,
    reserveMags: l.reserveMags,
    ability: l.ability,
    abilityCount: l.abilityCount,
  } satisfies Profile;
});

export const INFANTRY = PROFILES.filter((p): p is Profile => p.kind === 'INFANTRY');
export const AIR = PROFILES.filter((p): p is AirProfile => p.kind === 'AIR');
export const profileById = (id: string): Profile => {
  const p = INFANTRY.find((q) => q.id === id);
  if (!p) throw new Error(`Unknown infantry profile ${id}`);
  return p;
};
