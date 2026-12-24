import { DT, eyeHeight, TICK_RATE } from './core.ts';
import { clamp, dist2, lerp, yawTo } from './math.ts';
import type { AirProfile, AirRole } from './units.ts';
import { AIR, BLUE, RED } from './units.ts';
import type { Unit, World } from './world.ts';

export const AIR_STATES = ['STANDBY', 'EN_ROUTE', 'ON_STATION', 'RTB', 'REARMING'] as const;
export type AirState = (typeof AIR_STATES)[number];

export interface AirAsset {
  p: AirProfile;
  state: AirState;
  /** Seconds left in the current state. */
  t: number;
  /** Percent. Reaching the reserve sends the aircraft home. */
  fuel: number;
  ammo: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  tx: number;
  tz: number;
  caller: Unit | null;
  nextFire: number;
  acted: boolean;
}

export type AirReject =
  | 'AIR_BUSY' | 'AIR_NO_AMMO' | 'AIR_NO_COMMS' | 'AIR_UNDERGROUND' | 'AIR_DANGER_CLOSE' | 'AIR_NO_FIRE_AREA' | 'AIR_NOT_OBSERVED'
  | 'AIR_LZ_BLOCKED' | 'AIR_LZ_HOT' | 'AIR_NOTHING_TO_LIFT' | 'AIR_NOT_ALLOWED';

/** Game-scaled station time, orbit and safety distances. None of these describe a real aircraft. */
export const AIR_TUNING: Readonly<Record<AirRole, { station: number; orbit: number; alt: number; safe: number }>> = {
  RECON_STRIKE_UAV: { station: 48, orbit: 30, alt: 46, safe: 10 },
  ATTACK_HELICOPTER: { station: 24, orbit: 40, alt: 23, safe: 13 },
  ASSAULT_HELICOPTER: { station: 11, orbit: 0, alt: 0, safe: 0 },
  CAS_JET: { station: 6, orbit: 0, alt: 75, safe: 26 },
};
export const UAV_VIEW = 38;
const RTB_TIME = 7;
const RESERVE = 12;
const BASE_Z = 190;
const OBSERVE_RANGE = 175;

export class AirWing {
  readonly assets: AirAsset[];
  private readonly w: World;

  constructor(w: World) {
    this.w = w;
    this.assets = AIR.map((p) => ({ p, state: 'STANDBY', t: 0, fuel: 100, ammo: p.ammo, x: 0, y: 60, z: BASE_Z, yaw: 0, tx: 0, tz: 0, caller: null, nextFire: 0, acted: false }));
  }

  /** Requests support at a ground point. Returns null when accepted, otherwise the reason for refusal. */
  call(by: Unit, index: number, x: number, z: number): AirReject | null {
    const { w } = this;
    const a = this.assets[index];
    if (!a || by.p.faction !== BLUE || !w.alive(by) || w.winner !== -1) return 'AIR_NOT_ALLOWED';
    if (by.core.layer) return 'AIR_UNDERGROUND';
    const radio = w.units.some((u) => u.p.role === 'RADIO_OPERATOR' && w.alive(u) && !u.core.layer);
    if (!radio && by.p.role !== 'SQUAD_COMMANDER') return 'AIR_NO_COMMS';
    const tx = clamp(x, -95, 95);
    const tz = clamp(z, -95, 95);
    const { role } = a.p;
    const delay = by.p.role === 'RADIO_OPERATOR' ? 0.8 : radio ? 1 : 1.5;

    if (role === 'RECON_STRIKE_UAV' && a.state === 'ON_STATION') {
      if (a.ammo <= 0) return 'AIR_NO_AMMO';
      const no = this.clearance(a, tx, tz);
      if (no) return no;
      a.ammo--;
      w.strikes.push({ kind: 'MISSILE', x: tx, z: tz, at: w.now + 2.2, owner: by, side: BLUE });
      w.emit(1, ['i', 'MISSILE', tx, tz, 2.2]);
      w.log(1, 'AIR_RELEASE', a.p.callsign);
      return null;
    }
    if (a.state !== 'STANDBY') return 'AIR_BUSY';
    if (role === 'ASSAULT_HELICOPTER') {
      const nav = w.map.nav;
      for (let dz = -4; dz <= 4; dz += 2) for (let dx = -4; dx <= 4; dx += 2) if (!nav.isFree(tx + dx, tz + dz)) return 'AIR_LZ_BLOCKED';
      if (w.units.some((u) => u.p.faction === RED && !u.dead && w.seen(u) && !u.core.layer && dist2(u.core.x, u.core.z, tx, tz) < 484)) return 'AIR_LZ_HOT';
      if (!w.units.some((u) => u.p.faction === BLUE && ((u.dead && w.tickets[BLUE] > 0) || u.downed))) return 'AIR_NOTHING_TO_LIFT';
    } else if (role !== 'RECON_STRIKE_UAV') {
      const no = this.clearance(a, tx, tz);
      if (no) return no;
    }
    Object.assign(a, { state: 'EN_ROUTE', t: a.p.responseTime * delay, tx, tz, caller: by, acted: false, nextFire: 0, fuel: 100 });
    w.log(1, 'AIR_ACCEPTED', a.p.callsign, Math.round(a.t));
    return null;
  }

  /** Coordination with ground forces: no-fire area, distance from friendly troops and an observed target. */
  private clearance(a: AirAsset, x: number, z: number): AirReject | null {
    const { w } = this;
    const { nfa } = w.map;
    if (dist2(x, z, nfa.x, nfa.z) < (nfa.r + 4) ** 2) return 'AIR_NO_FIRE_AREA';
    const { safe } = AIR_TUNING[a.p.role];
    if (w.units.some((u) => u.p.faction === BLUE && !u.dead && !u.core.layer && dist2(u.core.x, u.core.z, x, z) < safe * safe)) return 'AIR_DANGER_CLOSE';
    return this.observed(x, z) ? null : 'AIR_NOT_OBSERVED';
  }

  private observed(x: number, z: number): boolean {
    const { w } = this;
    const uav = this.assets.find((a) => a.p.role === 'RECON_STRIKE_UAV')!;
    if (uav.state === 'ON_STATION' && dist2(uav.tx, uav.tz, x, z) < UAV_VIEW * UAV_VIEW) return true;
    const ping = w.pings[BLUE];
    if (ping && ping.until > w.now && dist2(ping.x, ping.z, x, z) < 100) return true;
    const gy = w.map.coll.ground(x, 50, z, 0.1);
    return w.units.some(
      (u) =>
        u.p.faction === BLUE && w.alive(u) && !u.core.layer && dist2(u.core.x, u.core.z, x, z) < OBSERVE_RANGE ** 2 &&
        w.map.coll.clear(u.core.x, u.core.y + eyeHeight(u.core.crouch), u.core.z, x, gy + 0.6, z),
    );
  }

  step(): void {
    const { w } = this;
    for (const a of this.assets) {
      const tune = AIR_TUNING[a.p.role];
      if (a.state === 'STANDBY') continue;
      a.t -= DT;
      switch (a.state) {
        case 'EN_ROUTE':
          this.approach(a);
          if (a.t <= 0) {
            a.state = 'ON_STATION';
            a.t = tune.station;
            w.log(1, 'AIR_ON_STATION', a.p.callsign);
            w.emit(3, ['a', this.assets.indexOf(a)]);
          }
          break;
        case 'ON_STATION':
          a.fuel = RESERVE + (100 - RESERVE) * clamp(a.t / tune.station, 0, 1);
          this.work(a);
          if (a.t <= 0) {
            a.state = 'RTB';
            a.t = RTB_TIME;
            w.log(1, a.p.role === 'RECON_STRIKE_UAV' || a.p.role === 'ATTACK_HELICOPTER' ? 'AIR_BINGO_FUEL' : 'AIR_RTB', a.p.callsign);
          }
          break;
        case 'RTB': {
          const k = 1 - clamp(a.t / RTB_TIME, 0, 1);
          a.x -= Math.sin(a.yaw) * (18 + 40 * k) * DT;
          a.z -= Math.cos(a.yaw) * (18 + 40 * k) * DT;
          a.y += 5 * DT;
          if (a.t <= 0) {
            a.state = 'REARMING';
            a.t = a.p.cooldown;
          }
          break;
        }
        case 'REARMING':
          if (a.t <= 0) {
            a.state = 'STANDBY';
            a.t = 0;
            a.ammo = a.p.ammo;
            a.fuel = 100;
            w.log(1, 'AIR_READY', a.p.callsign);
          }
          break;
      }
    }
    if (w.tick % (TICK_RATE * 4) === 0) this.autopilot();
  }

  /** Flies in from the south during the last seconds of the response time. */
  private approach(a: AirAsset): void {
    const tune = AIR_TUNING[a.p.role];
    const span = a.p.role === 'CAS_JET' ? 3 : 9;
    const k = 1 - clamp(a.t / span, 0, 1);
    const ez = a.tz + tune.orbit;
    a.x = lerp(a.tx * 0.3, a.tx, k);
    a.z = lerp(BASE_Z, a.p.role === 'CAS_JET' ? a.tz + 110 : ez, k);
    a.y = a.p.role === 'ASSAULT_HELICOPTER' ? lerp(40, 22, k) : tune.alt;
    a.yaw = yawTo(a.tx * 0.7, a.tz - BASE_Z);
  }

  private work(a: AirAsset): void {
    const { w } = this;
    const tune = AIR_TUNING[a.p.role];
    const done = tune.station - a.t;
    switch (a.p.role) {
      case 'RECON_STRIKE_UAV': {
        this.orbit(a, done * 0.3, tune.orbit, tune.alt);
        if (w.tick % 6) break;
        for (const u of w.units)
          if (u.p.faction === RED && !u.dead && !u.core.layer && dist2(u.core.x, u.core.z, a.tx, a.tz) < UAV_VIEW * UAV_VIEW && !w.map.coll.covered(u.core.x, u.core.y + 1.8, u.core.z)) u.visUntil = Math.max(u.visUntil, w.now + 0.6);
        break;
      }
      case 'ATTACK_HELICOPTER': {
        this.orbit(a, done * 0.22, tune.orbit, tune.alt);
        if (done < 1.5 || w.now < a.nextFire) break;
        const targets = w.units.filter((u) => u.p.faction === RED && !u.dead && !u.core.layer && w.seen(u) && dist2(u.core.x, u.core.z, a.tx, a.tz) < 1600);
        const safe = (x: number, z: number): boolean => !w.units.some((u) => u.p.faction === BLUE && !u.dead && !u.core.layer && dist2(u.core.x, u.core.z, x, z) < tune.safe ** 2);
        const t = targets.find((u) => safe(u.core.x, u.core.z));
        const x = t ? t.core.x : a.tx;
        const z = t ? t.core.z : a.tz;
        const nfa = w.map.nfa;
        if (!safe(x, z) || dist2(x, z, nfa.x, nfa.z) < (nfa.r + 4) ** 2) {
          a.nextFire = w.now + 1;
          break;
        }
        if (a.ammo > 0 && Math.floor(done / 5) >= a.p.ammo - a.ammo) {
          a.ammo--;
          a.nextFire = w.now + 1.6;
          for (let i = 0; i < 2; i++) {
            const rx = x + w.rng.gauss() * 1.6;
            const rz = z + w.rng.gauss() * 1.6;
            w.strikes.push({ kind: 'HELI_ROCKET', x: rx, z: rz, at: w.now + 0.9 + i * 0.22, owner: a.caller, side: BLUE });
            w.emit(3, ['r', Math.round(a.x), Math.round(a.y), Math.round(a.z), Math.round(rx * 10) / 10, Math.round(rz * 10) / 10, 0.9 + i * 0.22]);
          }
        } else {
          // Cannon burst: pins the area and wears down whoever is caught in the open.
          a.nextFire = w.now + 0.9;
          const gy = w.map.coll.ground(x, 50, z, 0.1);
          w.emit(3, ['b', Math.round(a.x), Math.round(a.y), Math.round(a.z), Math.round(x * 10) / 10, Math.round(gy * 10) / 10, Math.round(z * 10) / 10]);
          for (const u of w.units) {
            if (u.p.faction !== RED || u.dead || u.core.layer) continue;
            const d2 = dist2(u.core.x, u.core.z, x, z);
            if (d2 > 49) continue;
            const open = w.map.coll.clear(a.x, a.y - 1, a.z, u.core.x, u.core.y + 1, u.core.z);
            w.suppress(u, open ? 38 : 22, a.caller);
            if (open && d2 < 9) w.hurt(u, 34, a.caller, yawTo(a.x - u.core.x, a.z - u.core.z));
          }
        }
        break;
      }
      case 'ASSAULT_HELICOPTER': {
        const down = clamp(done / 3, 0, 1);
        const up = clamp((done - 7.5) / 3.5, 0, 1);
        a.x = a.tx;
        a.z = a.tz;
        a.y = lerp(22, 0, down) + 24 * up * up;
        if (!a.acted && done > 4.2) {
          a.acted = true;
          this.unload(a);
        }
        break;
      }
      case 'CAS_JET': {
        a.z = a.tz + 110 - done * 95;
        a.x = a.tx;
        a.yaw = 0;
        a.y = tune.alt;
        if (!a.acted && done > 0.55) {
          a.acted = true;
          const no = this.clearance(a, a.tx, a.tz);
          if (no === 'AIR_DANGER_CLOSE' || no === 'AIR_NO_FIRE_AREA') {
            w.log(1, 'AIR_ABORT', a.p.callsign);
            break;
          }
          a.ammo--;
          w.strikes.push({ kind: 'BOMB', x: a.tx, z: a.tz, at: w.now + 1.5, owner: a.caller, side: BLUE });
          w.emit(3, ['i', 'BOMB', Math.round(a.tx * 10) / 10, Math.round(a.tz * 10) / 10, 1.5]);
          w.log(1, 'AIR_RELEASE', a.p.callsign);
        }
        break;
      }
    }
  }

  private orbit(a: AirAsset, ang: number, r: number, alt: number): void {
    a.x = a.tx + Math.sin(ang) * r;
    a.z = a.tz + Math.cos(ang) * r;
    a.y = alt;
    a.yaw = a.p.role === 'ATTACK_HELICOPTER' ? yawTo(a.tx - a.x, a.tz - a.z) : ang - Math.PI / 2;
  }

  /** Up to four casualties return to action beside the landing zone, wounded troops nearby are treated. */
  private unload(a: AirAsset): void {
    const { w } = this;
    let n = 0;
    for (const u of w.units) {
      if (u.p.faction !== BLUE) continue;
      if (u.downed && !u.core.layer && dist2(u.core.x, u.core.z, a.tx, a.tz) < 196) {
        u.downed = false;
        u.hp = 80;
        w.log(1, 'EVACUATED', u.callsign);
      } else if (u.dead && n < 4 && w.tickets[BLUE] > 0) {
        w.tickets[BLUE]--;
        const ang = n * 1.6;
        const c = w.map.nav.nearest(a.tx + Math.sin(ang) * 4, a.tz + Math.cos(ang) * 4, 6);
        w.revive(u, { x: w.map.nav.px(c), z: w.map.nav.pz(c) }, 0);
        n++;
      }
    }
  }

  /** When no human leads the blue side, its radio net still works on its own at a modest pace. */
  private autopilot(): void {
    const { w } = this;
    if (w.winner !== -1 || w.units.some((u) => u.p.faction === BLUE && u.human && !u.dead)) return;
    const by = w.units.find((u) => u.p.role === 'RADIO_OPERATOR' && w.alive(u)) ?? w.units.find((u) => u.p.role === 'SQUAD_COMMANDER' && w.alive(u));
    if (!by) {
      // Nobody left to call: the lift comes to the rear by itself so the side is never stuck.
      const lift = this.assets.find((a) => a.p.role === 'ASSAULT_HELICOPTER')!;
      if (lift.state === 'STANDBY' && w.tickets[BLUE] > 0) Object.assign(lift, { state: 'EN_ROUTE', t: lift.p.responseTime * 1.5, tx: 0, tz: 70, caller: null, acted: false, fuel: 100 });
      return;
    }
    const idx = (r: AirRole): number => this.assets.findIndex((a) => a.p.role === r);
    if (w.units.filter((u) => u.p.faction === BLUE && u.dead).length >= 3) this.call(by, idx('ASSAULT_HELICOPTER'), 0, 70);
    const seen = w.units.filter((u) => u.p.faction === RED && !u.dead && !u.core.layer && w.seen(u));
    const lead = w.leader(BLUE);
    if (lead) this.call(by, idx('RECON_STRIKE_UAV'), lead.core.x * 0.6, lead.core.z - 30);
    const t = seen[0];
    if (t) {
      this.call(by, idx('ATTACK_HELICOPTER'), t.core.x, t.core.z);
      if (seen.length > 2) this.call(by, idx('CAS_JET'), t.core.x, t.core.z);
    }
  }
}
