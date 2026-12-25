import type { Kit } from './arsenal.ts';
import { GRENADES, LAUNCHER_RELOAD, SHELLS, SIGHTS, WEAPONS } from './arsenal.ts';
import type { Climb } from './climb.ts';
import { CLIMB, climbAt, findClimb, posture } from './climb.ts';
import type { CollisionWorld } from './collision.ts';
import { CONFIG } from './config.ts';
import { clamp, lerp } from './math.ts';

export const TICK_RATE = 30;
export const DT = 1 / TICK_RATE;

export const BTN = { FIRE: 1, ADS: 2, SPRINT: 4, CROUCH: 8, RELOAD: 16, USE: 32, JUMP: 64, MODE: 128, THROW: 256 } as const;
/** Single commands that travel with one input. */
export const CMD = { NONE: 0, FRAG: 1, SMOKE: 2, STUN: 3, HE: 4, SHELL_SMOKE: 5, ILLUM: 6, TIMER: 7, REMOTE: 8, DETONATE: 9 } as const;

/** One simulation step of intent. People and opponents use the same one. */
export interface Input {
  seq: number;
  /** Strafe and forward, each in [-1, 1]. */
  mx: number;
  mz: number;
  yaw: number;
  pitch: number;
  b: number;
  cmd: number;
  /** How much of this step the picture shows that is drawn right after it, 0-1. A round leaves from the place of the eye in that picture. */
  share?: number;
}
export const idleInput = (yaw = 0): Input => ({ seq: 0, mx: 0, mz: 0, yaw, pitch: 0, b: 0, cmd: 0 });

/** Everything about a fighter that only depends on the own input, so that a client can run it ahead of a server. */
export interface Core {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  air: boolean;
  crouch: 0 | 1;
  sprint: 0 | 1;
  /** 0 = from the hip, 1 = looking through the sight. */
  ads: number;
  stamina: number;
  /** Weapon at rest on cover, set by the game. */
  rest: 0 | 1;
  /** 0 = rifle, 1 = launcher. */
  mode: 0 | 1;
  ammo: number;
  reserve: number;
  reloadT: number;
  fireT: number;
  bloom: number;
  /** Height of the eye above the feet, eased between the postures, how far it stays behind the feet on steps and landings, and how fast that changes. */
  tall: number;
  sink: number;
  sinkV: number;
  /** Turn of the view by recoil. */
  kp: number;
  ky: number;
  /** Recoil and growth of the spread at the moment the last round left, before its own. */
  sp: number;
  sy: number;
  sb: number;
  /** Turn of the view by hands that shake under pressure or in shock, and the clock of it. */
  wp: number;
  wy: number;
  shakeT: number;
  burst: number;
  /** Launcher: loaded round (-1 = empty), wanted round, rounds left. */
  shell: number;
  shellSel: number;
  shells: [number, number, number];
  /** Hand grenades: chosen kind, number left, time since the arm went back (negative = after the throw). */
  nade: number;
  nades: [number, number, number];
  throwT: number;
  charges: number;
  trigger: 0 | 1;
  placeT: number;
  walked: number;
  prevB: number;
  /** Way over a wall that the body is on, seconds along it, 1 while it goes back down, and seconds until the next one can begin. */
  climb: Climb | null;
  climbT: number;
  climbBack: 0 | 1;
  climbRest: number;
}
export const makeCore = (k: Kit, x: number, y: number, z: number): Core => ({
  x, y, z, vx: 0, vy: 0, vz: 0, air: false, crouch: 0, sprint: 0, ads: 0, stamina: 100, rest: 0, mode: 0, reloadT: 0, fireT: 0, bloom: 0, tall: eyeHeight(0), sink: 0, sinkV: 0, kp: 0, ky: 0, sp: 0, sy: 0, sb: 0, wp: 0, wy: 0, shakeT: 0, burst: 0, throwT: 0, placeT: 0, walked: 0, prevB: 0, trigger: 0, nade: 0, shellSel: 0, climb: null, climbT: 0, climbBack: 0, climbRest: 0,
  ...supplies(k),
});
/** Full load for a kit. */
export const supplies = (k: Kit): Pick<Core, 'ammo' | 'reserve' | 'shell' | 'shells' | 'nades' | 'charges'> => ({
  ammo: WEAPONS[k.weapon].rounds, reserve: WEAPONS[k.weapon].rounds * WEAPONS[k.weapon].spare, shell: k.launcher ? 0 : -1,
  shells: SHELLS.map((s) => (k.launcher ? s.count : 0)) as [number, number, number], nades: GRENADES.map((g) => g.count) as [number, number, number], charges: k.charges,
});

/** Conditions set by the game. */
export interface Mods {
  able: boolean;
  suppression: number;
  /** 0 = fine, 1 = fully stunned. */
  stun: number;
  /** 0 = fine, 1 = the first moment after a blast close by. */
  shock: number;
  /** Lost share of the speed. */
  slow: number;
}
export const CALM: Mods = { able: true, suppression: 0, stun: 0, shock: 0, slow: 0 };
export const OUT = { FIRED: 1, RELOAD: 2, LOADED: 4, LANDED: 8, HARD_LANDING: 16, JUMPED: 32, STEP: 64, SHELL: 128, PIN: 256, THROW: 512, EMPTY: 1024, MODE: 2048, CLIMB: 4096 } as const;

const P = CONFIG.people;
export const RADIUS = 0.32;
export const bodyHeight = (crouch: number): number => (crouch ? P.crouchedHeightM : P.soldierHeightM);
export const eyeHeight = (crouch: number): number => (crouch ? P.crouchedEyeM : P.standingEyeM);
/** The same as others see and hit it: on the way over a wall the body is folded up. */
export const statureOf = (c: Core): number => (c.climb ? c.tall + 0.14 : bodyHeight(c.crouch));
export const eyeOf = (c: Core): number => (c.climb ? c.tall : eyeHeight(c.crouch));
export const PIN_SEC = 0.38;
const AFTER_THROW = 0.55;
const FALL = 15;
/** Height of the eye of someone who lies on the ground. */
const DOWN_EYE = 0.34;
/** Turn of the view in radians when the hands shake most: under fire, after a stun grenade, after a blast. */
const SHAKE = { suppression: 0.0045, stun: 0.016, shock: 0.022 } as const;

export function stepCore(c: Core, i: Input, k: Kit, m: Mods, coll: CollisionWorld): number {
  const w = WEAPONS[k.weapon];
  const pressed = i.b & ~c.prevB;
  c.prevB = i.b;
  const feet = c.y;
  if (!m.able) {
    c.vx = c.vz = 0;
    c.sprint = 0;
    c.ads = Math.max(0, c.ads - DT * 6);
    c.reloadT = c.throwT = c.placeT = 0;
    c.wp = c.wy = 0;
    // Someone who is hit half way over a wall falls from there.
    if (c.climb) c.air = true;
    c.climb = null;
    const fell = settle(c, coll);
    follow(c, feet, DOWN_EYE, 6);
    return fell;
  }
  let out = 0;
  command(c, i.cmd, k);

  // Posture and movement.
  let mx = clamp(i.mx, -1, 1);
  let mz = clamp(i.mz, -1, 1);
  const len = Math.sqrt(mx * mx + mz * mz);
  if (len > 1) {
    mx /= len;
    mz /= len;
  }
  if (i.b & BTN.CROUCH) c.crouch = 1;
  else if (c.crouch && !coll.blocked(c.x, c.y, c.z, RADIUS - 0.04, P.soldierHeightM)) c.crouch = 0;
  c.climbRest = Math.max(0, c.climbRest - DT);
  if (!c.climb && i.b & BTN.JUMP && c.climbRest <= 0 && c.throwT === 0 && c.placeT <= 0) {
    c.climb = wayOver(c, i, m, w.weightKg, coll);
    if (c.climb) {
      c.climbT = 0;
      c.climbBack = 0;
      c.stamina -= effort(c.climb);
      c.reloadT = 0;
      out |= OUT.CLIMB;
    }
  }
  const busy = c.throwT !== 0 || c.placeT > 0 || c.climb !== null;
  const aim = (i.b & BTN.ADS) !== 0 && c.reloadT <= 0 && !busy && !c.air;
  c.sprint = (i.b & BTN.SPRINT) !== 0 && mz > 0.5 && !c.crouch && !aim && !busy && !(i.b & BTN.FIRE) && c.stamina > (c.sprint ? 0 : 18) && m.stun < 0.3 && m.shock < 0.3 && m.slow < 0.12 ? 1 : 0;
  if (!c.climb) c.stamina = clamp(c.stamina + (c.sprint ? -(5.5 + w.weightKg * 0.35) : len > 0.1 ? 9 : 15) * DT, 0, 100);
  c.ads = clamp(c.ads + (aim && !c.sprint ? DT : -DT * 1.25) / (w.raise * SIGHTS[k.sight].raise), 0, 1);
  if (c.climb) goOver(c, i, c.climb);
  else {
    let speed = w.speed * (c.sprint ? 1.46 : c.crouch ? 0.48 : lerp(1, 0.52, c.ads)) * (1 - 0.3 * (m.suppression / 100)) * (1 - 0.6 * m.stun) * (1 - m.slow) * (c.placeT > 0 ? 0.1 : 1);
    if (mz < 0) speed *= 0.82;
    const s = Math.sin(i.yaw);
    const q = Math.cos(i.yaw);
    const a = Math.min(1, (c.air ? 1.6 : 12) * DT);
    c.vx += ((q * mx - s * mz) * speed - c.vx) * a;
    c.vz += ((-s * mx - q * mz) * speed - c.vz) * a;
    if (len < 0.05 && !c.air && c.vx * c.vx + c.vz * c.vz < 0.01) c.vx = c.vz = 0;
    if (pressed & BTN.JUMP && !c.air && c.crouch === 0 && c.stamina > 12) {
      c.vy = 4.7;
      c.air = true;
      c.stamina -= 10;
      out |= OUT.JUMPED;
    }
    if (c.vx || c.vz) {
      const px = c.x;
      const pz = c.z;
      coll.move(c, c.vx * DT, c.vz * DT, RADIUS, bodyHeight(c.crouch));
      // Walls take away the blocked part of the velocity.
      c.vx = clamp((c.x - px) / DT, -Math.abs(c.vx), Math.abs(c.vx));
      c.vz = clamp((c.z - pz) / DT, -Math.abs(c.vz), Math.abs(c.vz));
      if (!c.air) {
        const v = Math.sqrt(c.vx * c.vx + c.vz * c.vz);
        c.walked += v * DT;
        if (c.walked > (c.crouch ? 0.62 : c.sprint ? 1.32 : 0.62 + v * 0.1) && v > 0.4) {
          c.walked = 0;
          out |= OUT.STEP;
        }
      }
    }
    const down = settle(c, coll);
    // Someone who comes down right beside something low is moved away from it.
    if (down) coll.move(c, 0, 0, RADIUS, bodyHeight(c.crouch));
    out |= down;
    follow(c, feet, eyeHeight(c.crouch), 11);
  }

  // The hands shake and the view with them, so the sight always shows where the round will go.
  const shaky = SHAKE.suppression * (m.suppression / 100) ** 1.5 + SHAKE.stun * m.stun + SHAKE.shock * m.shock;
  c.shakeT = (c.shakeT + DT) % 600;
  c.wy = shaky * (Math.sin(c.shakeT * 5.1) * 0.6 + Math.sin(c.shakeT * 8.7 + 1.3) * 0.4);
  c.wp = shaky * (Math.sin(c.shakeT * 6.3 + 0.7) * 0.5 + Math.sin(c.shakeT * 9.9) * 0.35);

  // Recoil settles back, the spread shrinks.
  const calm = Math.exp(-(c.fireT > -0.06 ? 3.2 : 8.5) * DT);
  c.kp *= calm;
  c.ky *= calm;
  c.bloom = Math.max(0, c.bloom - (0.004 + c.bloom * 4) * DT);
  c.fireT = Math.max(c.fireT - DT, -1);
  if (c.fireT < -0.18) c.burst = 0;

  // Hand grenade: pull back, hold, let go.
  if (c.throwT < 0) c.throwT = Math.min(0, c.throwT + DT);
  else if (c.throwT > 0) {
    c.throwT += DT;
    if (!(i.b & BTN.THROW) && c.throwT >= PIN_SEC) {
      c.nades[c.nade]!--;
      c.throwT = -AFTER_THROW;
      out |= OUT.THROW;
    }
  } else if (pressed & BTN.THROW && c.nades[c.nade]! > 0 && c.placeT <= 0) {
    c.throwT = DT;
    c.reloadT = 0;
    out |= OUT.PIN;
  }

  // Rifle and launcher.
  if (k.launcher && pressed & BTN.MODE && !busy) {
    c.mode = c.mode ? 0 : 1;
    c.reloadT = 0;
    c.fireT = Math.max(c.fireT, 0.3);
    out |= OUT.MODE;
  }
  if (c.reloadT > 0) {
    c.reloadT -= DT;
    if (c.reloadT <= 0) {
      c.reloadT = 0;
      if (c.mode) {
        c.shell = c.shellSel;
        c.shells[c.shellSel]!--;
      } else {
        const take = Math.min(w.rounds - c.ammo, c.reserve);
        c.ammo += take;
        c.reserve -= take;
      }
      out |= OUT.LOADED;
    }
  } else if (!busy) {
    const wants = pressed & BTN.RELOAD;
    if (c.mode) {
      if ((c.shell < 0 || (c.shell !== c.shellSel && wants)) && c.shells[c.shellSel]! > 0 && c.fireT <= -0.12) {
        // The round that comes out goes back into its pouch.
        if (c.shell >= 0) c.shells[c.shell]!++;
        c.shell = -1;
        c.reloadT = LAUNCHER_RELOAD;
        out |= OUT.RELOAD;
      }
    } else if (c.reserve > 0 && c.ammo < w.rounds && (wants || (c.ammo === 0 && c.fireT <= -0.15))) {
      c.reloadT = w.reload * (c.ammo === 0 ? 1.12 : 1);
      out |= OUT.RELOAD;
    }
  }
  if (i.b & BTN.FIRE && c.fireT <= 0 && c.reloadT <= 0 && !busy && !c.sprint) {
    c.sp = c.kp;
    c.sy = c.ky;
    c.sb = c.bloom;
    if (c.mode) {
      if (pressed & BTN.FIRE && c.shell >= 0) {
        c.fireT = 0.5;
        c.kp += 0.035;
        out |= OUT.SHELL;
      }
    } else if (c.ammo > 0 && (w.auto || pressed & BTN.FIRE)) {
      c.ammo--;
      c.fireT = Math.max(c.fireT, -DT) + 60 / w.rpm;
      kick(c, w.kick);
      c.bloom = Math.min(w.bloomMax, c.bloom + w.bloom * (c.rest ? 0.5 : 1));
      out |= OUT.FIRED;
    } else if (pressed & BTN.FIRE && c.ammo === 0) out |= OUT.EMPTY;
  }
  return out;
}

// ---------------------------------------------------------------- over walls
const effort = (p: Climb): number => CLIMB.stamina[p.high ? 'pull' : 'vault'][p.quiet ? 'quiet' : 'fast'];

/**
 * The climb that the jump key begins right now, or null when there is nothing to climb: towards where the legs go, or ahead for someone who stands.
 * Crouched people let themselves over slowly and without noise, everyone else takes the wall with speed.
 */
export function wayOver(c: Core, i: Input, m: Mods, weightKg: number, coll: CollisionWorld): Climb | null {
  // Nobody jumps backwards or sideways over something they do not see.
  if (i.mz < -0.05 || Math.abs(i.mx) > 2.2 * i.mz + 0.05) return null;
  const s = Math.sin(i.yaw);
  const q = Math.cos(i.yaw);
  const l = Math.sqrt(i.mx * i.mx + i.mz * i.mz);
  const [mx, mz] = l > 0.05 ? [i.mx / l, i.mz / l] : [0, 1];
  const p = findClimb(coll, c, q * mx - s * mz, -s * mx - q * mz, c.crouch === 1, RADIUS, bodyHeight(c.crouch));
  if (!p || c.stamina < effort(p)) return null;
  // Heavy weapons, wounds and shock take time. Whole steps, so that the last one is as long as the others.
  p.sec = Math.round((p.sec * (1 + Math.max(0, weightKg - 4) * 0.022) * (1 + 0.6 * m.slow + 0.5 * m.stun)) / DT) * DT;
  return p;
}

const POSE = posture();
/** One step of a climb. Pulling back during its first half lets the body down again where it came from. */
function goOver(c: Core, i: Input, p: Climb): void {
  if (i.mz < -0.3 && c.climbT < p.sec * 0.5) c.climbBack = 1;
  c.climbT = clamp(c.climbT + (c.climbBack ? -1.35 : 1) * DT, 0, p.sec);
  const over = c.climbBack ? c.climbT <= 0 : c.climbT > p.sec - 1e-6;
  const { along, y, tall } = climbAt(p, c.climbT / p.sec, POSE);
  const x = p.x + p.dx * along;
  const z = p.z + p.dz * along;
  c.vx = (x - c.x) / DT;
  c.vz = (z - c.z) / DT;
  c.vy = 0;
  Object.assign(c, { x, y, z, tall, air: false });
  rise(c, 24);
  if (!over) return;
  c.climb = null;
  c.climbRest = CLIMB.rest[p.quiet ? 'quiet' : 'fast'];
  const v = c.climbBack ? 0 : p.v1;
  c.vx = p.dx * v;
  c.vz = p.dz * v;
  // Whatever is left below the feet is a fall.
  if (!c.climbBack && y - p.ground > 0.02) {
    c.air = true;
    c.vy = -(p.high ? CLIMB.sinks.pull : CLIMB.sinks.vault);
  }
}

/** The muzzle climbs, wanders to one side and then back. The same burst always moves the same way. */
function kick(c: Core, w: readonly [number, number]): void {
  const n = c.burst++;
  const soft = (c.crouch ? 0.82 : 1) * (c.rest ? 0.42 : 1) * lerp(1.15, 0.86, c.ads);
  const climb = n < 2 ? 1.25 : n < 9 ? 1 : 0.55;
  const noise = Math.sin(n * 12.9898 + 4.1) * 0.5;
  c.kp = Math.min(0.19, c.kp + w[0] * climb * (1 + noise * 0.3) * soft);
  c.ky = clamp(c.ky + w[1] * (Math.sin(n * 0.52 + 0.8) * 0.9 + noise) * soft, -0.12, 0.12);
}

function command(c: Core, cmd: number, k: Kit): void {
  if (cmd >= CMD.FRAG && cmd <= CMD.STUN && c.throwT <= 0) c.nade = cmd - CMD.FRAG;
  else if (cmd >= CMD.HE && cmd <= CMD.ILLUM && k.launcher) c.shellSel = cmd - CMD.HE;
  else if (cmd === CMD.TIMER) c.trigger = 0;
  else if (cmd === CMD.REMOTE) c.trigger = 1;
}

/** Gravity, slopes and steps. */
function settle(c: Core, coll: CollisionWorld): number {
  const g = coll.ground(c.x, c.y, c.z);
  if (c.air) {
    c.vy -= FALL * DT;
    if (c.vy > 0) {
      const top = c.y + bodyHeight(c.crouch) - 0.1;
      if (coll.raycast(c.x, top, c.z, 0, 1, 0, 0.12 + c.vy * DT) < 0.12 + c.vy * DT) c.vy = 0;
    }
    c.y += c.vy * DT;
    if (c.y > g || c.vy > 0) return 0;
    const hard = c.vy < -10.5;
    // The knees take the rest of the fall: the eye goes on down for a moment.
    c.sinkV = Math.max(-5, c.vy * 0.55);
    c.y = g;
    c.vy = 0;
    c.air = false;
    return OUT.LANDED | (hard ? OUT.HARD_LANDING : 0);
  }
  // Feet follow slopes and stairs, a real edge starts a fall.
  if (c.y - g > 0.36) {
    c.air = true;
    c.vy = 0;
    return 0;
  }
  c.y = g;
  return 0;
}

/** The eye goes along with the feet over steps and slopes and with the posture, without jumps. */
function follow(c: Core, feet: number, height: number, rate: number): void {
  c.sink += feet - c.y;
  rise(c, c.air ? 60 : 24);
  c.tall += (height - c.tall) * (1 - Math.exp(-rate * DT));
}
/** What the eye still lags behind goes back to nothing like a weight on a damped spring. */
function rise(c: Core, w: number): void {
  const e = Math.exp(-w * DT);
  const b = c.sinkV + w * c.sink;
  c.sink = (c.sink + b * DT) * e;
  c.sinkV = (b - w * (c.sink / e)) * e;
}

/** One-sigma angular dispersion of the next round. bloom: growth by the rounds before it. */
export function spreadOf(c: Core, k: Kit, m: Mods, bloom = c.bloom): number {
  const w = WEAPONS[k.weapon];
  const v = Math.min(1, Math.sqrt(c.vx * c.vx + c.vz * c.vz) / 4.4);
  const t = c.ads * c.ads * (3 - 2 * c.ads);
  if (w.steady) {
    // From the hip the first round of a calm shooter goes to the middle of the cross. Steps, bursts, jumps and pressure open it evenly around the middle.
    const wide = (0.9 * v + (2.2 * bloom) / w.bloomMax) * (c.crouch ? 0.72 : 1) * (c.rest ? 0.6 : 1) + (c.air ? 1.2 : 0) + (0.35 * m.suppression) / 100 + 1.2 * Math.max(m.stun, m.shock);
    // Through the sight no round leaves the mark. What is not exact there is seen: recoil and shaking hands move the view.
    return w.hip * Math.min(1.7, wide) * (1 - t);
  }
  const hip = w.hip * (1 + v * 0.8) * (c.crouch ? 0.72 : 1) * (c.rest ? 0.6 : 1);
  const ads = w.ads * (1 + v * 4) * (c.crouch ? 0.8 : 1);
  return lerp(hip, ads, t) * (c.air ? 2.6 : 1) * (1 + (m.suppression / 100) * lerp(0.5, 2.4, t) + Math.max(m.stun, m.shock) * 4) + bloom * lerp(1, 0.32, t);
}
