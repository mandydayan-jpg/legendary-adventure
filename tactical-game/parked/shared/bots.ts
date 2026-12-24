import type { Input } from './core.ts';
import { BTN, bodyHeight, DT, eyeHeight, idleInput } from './core.ts';
import type { Post, Shaft } from './map.ts';
import { angDiff, clamp, dist, dist2, yawTo } from './math.ts';
import type { Faction, InfantryRole } from './units.ts';
import { BLUE, RED } from './units.ts';
import { WEAPONS } from './weapons.ts';
import type { OrderId, ProjKind, Unit, World } from './world.ts';
import { PROJ_GRAVITY, PROJ_SPEED, SCENARIO } from './world.ts';

type Point = { x: number; z: number };
type Seen = Point & { y: number; t: number };

/** Working memory of one bot. Bots only produce an Input, so they obey exactly the same rules as people. */
export interface Brain {
  think: number;
  path: number[] | null;
  pi: number;
  goal: Point | null;
  nextPath: number;
  hug: boolean;
  tgt: number;
  tgtLos: boolean;
  reactAt: number;
  errAt: number;
  errY: number;
  errP: number;
  onTarget: number;
  burstEnd: number;
  pauseUntil: number;
  look: number;
  crouch: boolean;
  run: boolean;
  cover: Point | null;
  coverUntil: number;
  lkp: Seen | null;
  home: Post;
  mode: string;
  modeUntil: number;
  shots: number;
  use: boolean;
  seal: boolean;
  ability: number | null;
  abilityYaw: number;
  suppressLkp: boolean;
  /** Last order given to the unit; u.order may temporarily show what it is doing instead. */
  base: OrderId | null;
  sx: number;
  sz: number;
  stuckAt: number;
}

export const makeBrain = (home: Post): Brain => ({
  think: 0, path: null, pi: 0, goal: null, nextPath: 0, hug: false, tgt: 0, tgtLos: false, reactAt: 0, errAt: 0, errY: 0, errP: 0, onTarget: 0, burstEnd: 0,
  pauseUntil: 0, look: home.yaw, crouch: false, run: false, cover: null, coverUntil: 0, lkp: null, home, mode: '', modeUntil: 0, shots: 0, use: false, seal: false,
  ability: null, abilityYaw: 0, suppressLkp: false, base: null, sx: home.x, sz: home.z, stuckAt: 0,
});

const at = (u: Unit): Point => ({ x: u.core.x, z: u.core.z });
const gap = (u: Unit, p: Point): number => dist(u.core.x, u.core.z, p.x, p.z);

// ---- movement helpers --------------------------------------------------------------------------------------

function moveTo(w: World, u: Unit, p: Point, opts: { hug?: boolean; run?: boolean; slack?: number } = {}): void {
  const b = u.brain;
  b.run = opts.run ?? false;
  const slack = opts.slack ?? 1.2;
  if (gap(u, p) < slack) {
    b.path = null;
    b.goal = null;
    return;
  }
  const changed = !b.goal || dist2(b.goal.x, b.goal.z, p.x, p.z) > 2.2;
  if ((!changed && b.path) || w.now < b.nextPath || w.pathBudget <= 0) return;
  w.pathBudget--;
  b.path = w.nav(u.core.layer).findPath(u.core.x, u.core.z, p.x, p.z, opts.hug ?? false);
  b.pi = 0;
  b.goal = { x: p.x, z: p.z };
  b.nextPath = w.now + 0.7 + w.rng.next() * 0.3;
}
const halt = (u: Unit): void => {
  u.brain.path = null;
  u.brain.goal = null;
};

/** Walkable spot near a centre that hides a crouching body from the threat, preferring ones to fire from. */
function findCover(w: World, u: Unit, threat: Seen, c: Point, r: number): Point | null {
  const nav = w.nav(u.core.layer);
  const coll = w.coll(u.core.layer);
  const ey = threat.y + 1.55;
  let best: Point | null = null;
  let bestS = Infinity;
  for (let i = 0; i < 22; i++) {
    const x = c.x + (w.rng.next() * 2 - 1) * r;
    const z = c.z + (w.rng.next() * 2 - 1) * r;
    const k = nav.idx(x, z);
    if (nav.comp[k] !== nav.mainComp || !nav.cover[k]) continue;
    const px = nav.px(k);
    const pz = nav.pz(k);
    if (coll.clear(threat.x, ey, threat.z, px, 0.75, pz)) continue;
    let s = dist(px, pz, u.core.x, u.core.z) + dist(px, pz, c.x, c.z) * 0.4;
    if (!coll.clear(threat.x, ey, threat.z, px, 1.55, pz)) s += 5;
    for (const o of w.units) if (o !== u && !o.dead && dist2(o.core.x, o.core.z, px, pz) < 2.2) s += 8;
    if (s < bestS) {
      bestS = s;
      best = { x: px, z: pz };
    }
  }
  return best;
}

/** Fights from cover near a centre: move there, crouch under pressure, stand to shoot when the cover is in the way. */
function holdCover(w: World, u: Unit, c: Point, r: number): void {
  const b = u.brain;
  const threat = b.lkp;
  if (!threat) {
    if (gap(u, c) > r) moveTo(w, u, c, { hug: true, slack: r * 0.6 });
    else halt(u);
    b.crouch = u.still > 1.5;
    return;
  }
  if (!b.cover || w.now > b.coverUntil || gap(u, c) > r + 6) {
    b.cover = findCover(w, u, threat, c, r) ?? b.cover;
    b.coverUntil = w.now + 6 + w.rng.next() * 5;
  }
  if (b.cover && gap(u, b.cover) > 0.9) {
    moveTo(w, u, b.cover, { slack: 0.8, run: !b.tgtLos });
    b.crouch = false;
  } else {
    halt(u);
    b.look = yawTo(threat.x - u.core.x, threat.z - u.core.z);
    const pinned = u.supp > 45 || w.now < b.pauseUntil;
    b.crouch = pinned || b.tgtLos ? pinned || crouchedShot(w, u) : u.supp > 20;
  }
}
/** Can the unit see its target while crouching? If so it stays low. */
function crouchedShot(w: World, u: Unit): boolean {
  const t = w.unit(u.brain.tgt);
  if (!t) return false;
  return w.coll(u.core.layer).clear(u.core.x, u.core.y + eyeHeight(1), u.core.z, t.core.x, t.core.y + bodyHeight(t.core.crouch) * 0.7, t.core.z);
}

/** Gets out from under an announced impact, or drops flat when there is no time left. */
function dodge(w: World, u: Unit): boolean {
  const b = u.brain;
  if (u.core.layer || !w.strikes.length) return false;
  for (const s of w.strikes) {
    if (s.kind !== 'ROCKET' && s.side === u.p.faction && s.kind !== 'BOMB') continue;
    const d = gap(u, s);
    if (d > 10 || s.at - w.now < 0.15) continue;
    const k = d > 0.5 ? 11 / d : 0;
    const x = k ? s.x + (u.core.x - s.x) * k : s.x + 8;
    const z = k ? s.z + (u.core.z - s.z) * k : s.z + 8;
    const c = w.map.nav.nearest(x, z, 5);
    if (c < 0 || s.at - w.now < 0.7) {
      halt(u);
      b.crouch = true;
    } else {
      b.crouch = false;
      moveTo(w, u, { x: w.map.nav.px(c), z: w.map.nav.pz(c) }, { run: true, slack: 0.8 });
    }
    b.use = b.seal = false;
    return true;
  }
  return false;
}

// ---- perception --------------------------------------------------------------------------------------------

function perceive(w: World, u: Unit): void {
  const b = u.brain;
  const list: [Unit, number][] = [];
  for (const o of w.units) {
    if (o.p.faction === u.p.faction || !w.alive(o) || !w.seen(o) || o.core.layer !== u.core.layer) continue;
    let s = dist(o.core.x, o.core.z, u.core.x, u.core.z);
    if (o.id === b.tgt) s -= 12;
    if (w.now - o.firedAt < 2) s -= 10;
    list.push([o, s]);
  }
  list.sort((p, q) => p[1] - q[1]);
  let pick: Unit | null = null;
  let los = false;
  for (const [o] of list.slice(0, 3))
    if (w.los(u, o)) {
      pick = o;
      los = true;
      break;
    }
  pick ??= list[0]?.[0] ?? null;
  if (!pick) {
    b.tgt = 0;
    b.tgtLos = false;
    if (w.now - u.hurtAt < 1.5) b.look = u.hurtYaw;
    if (b.lkp && w.now - b.lkp.t > 14) b.lkp = null;
    return;
  }
  const c = pick.core;
  if (pick.id !== b.tgt || (los && !b.tgtLos)) {
    const skill = w.skill[u.p.faction];
    const turn = Math.abs(angDiff(yawTo(c.x - u.core.x, c.z - u.core.z), u.input.yaw));
    b.reactAt = w.now + (0.35 + dist(c.x, c.z, u.core.x, u.core.z) / 220 + turn * 0.18 + w.rng.next() * 0.3) / skill;
    b.onTarget = 0;
    b.errAt = 0;
  }
  b.tgt = pick.id;
  b.tgtLos = los;
  b.lkp = { x: c.x, y: c.y, z: c.z, t: w.now };
}

// ---- thrown and lobbed munitions ---------------------------------------------------------------------------

/** Aim pitch that lands a lobbed munition on the target, or null when it is out of reach. */
function lobPitch(kind: ProjKind, d: number, h: number): number | null {
  const v = PROJ_SPEED[kind];
  const g = PROJ_GRAVITY[kind];
  const lift = kind === 'GL40' ? 0.03 : 0.22;
  let best: number | null = null;
  let bestE = 1.6;
  for (let p = -0.4; p < 0.85; p += 0.02) {
    const t = d / (Math.cos(p) * v);
    const e = Math.abs((Math.sin(p) + lift) * v * t - 0.5 * g * t * t - h);
    if (e < bestE) {
      bestE = e;
      best = p;
    } else if (best !== null) break;
  }
  return best;
}
function lob(w: World, u: Unit, kind: ProjKind, p: Seen, safe: number): boolean {
  const c = u.core;
  if (c.abilityT > 0 || c.abilityN === 0) return false;
  if (w.units.some((o) => o.p.faction === u.p.faction && !o.dead && o.core.layer === c.layer && dist2(o.core.x, o.core.z, p.x, p.z) < safe * safe)) return false;
  if (u.p.faction === BLUE && dist2(p.x, p.z, w.map.nfa.x, w.map.nfa.z) < (w.map.nfa.r + 3) ** 2) return false;
  const pitch = lobPitch(kind, dist(c.x, c.z, p.x, p.z), p.y + 0.3 - (c.y + eyeHeight(c.crouch)));
  if (pitch === null) return false;
  const yaw = yawTo(p.x - c.x, p.z - c.z);
  const cp = Math.cos(pitch);
  const lift = Math.sin(pitch) + (kind === 'GL40' ? 0.03 : 0.22);
  const n = Math.sqrt(cp * cp + lift * lift);
  // The first metres of the arc must be clear of walls.
  if (w.coll(c.layer).raycast(c.x, c.y + eyeHeight(c.crouch), c.z, (-Math.sin(yaw) * cp) / n, lift / n, (-Math.cos(yaw) * cp) / n, 7) < 7) return false;
  u.brain.ability = pitch;
  u.brain.abilityYaw = yaw;
  return true;
}

// ---- blue behaviour ----------------------------------------------------------------------------------------

const SLOTS: Readonly<Record<string, readonly [number, number]>> = {
  SQUAD_COMMANDER: [-1.8, 2.6], LMG_GUNNER: [3, 3], MARKSMAN: [-3.4, 7.5], MEDIC: [0.6, 7.2], GRENADIER: [-3.4, 4.4], RADIO_OPERATOR: [1.6, 4.8], POINT_FIGHTER: [-3.2, 0.4],
};

function followLeader(w: World, u: Unit, lead: Unit): void {
  const b = u.brain;
  const [sx, sz] = SLOTS[u.p.role] ?? [0, 4];
  const side = u.id % 2 && u.p.role === 'POINT_FIGHTER' ? -sx : sx;
  const yaw = lead.input.yaw;
  const s = Math.sin(yaw);
  const c = Math.cos(yaw);
  let slot = { x: lead.core.x + c * side + s * sz, z: lead.core.z - s * side + c * sz };
  const nav = w.nav(lead.core.layer);
  if (!nav.walkable(lead.core.x, lead.core.z, slot.x, slot.z)) slot = { x: lead.core.x + s * Math.min(3, sz), z: lead.core.z + c * Math.min(3, sz) };
  const d = gap(u, slot);
  if (d > 2.4 || (lead.still < 0.5 && d > 1.3)) moveTo(w, u, slot, { run: d > 7, slack: 1.1 });
  else {
    halt(u);
    b.look = yaw + (u.id % 3 - 1) * 0.8;
  }
  b.crouch = lead.core.crouch === 1 || (u.still > 2 && lead.still > 2);
}

/** Without a human leader the squad works through the scenario goals by itself. */
function objective(w: World, from: Point): Point {
  const { map, obj } = w;
  if (obj.capture < 100) return map.junction;
  if (w.sealedCount() < SCENARIO.objectives.shaftsToSeal) return nearestShaft(w, from) ?? map.launcher;
  return map.launcher;
}
export function nearestShaft(w: World, p: Point): Shaft | null {
  let best: Shaft | null = null;
  let bd = Infinity;
  for (const s of w.map.shafts) {
    if (w.obj.sealed[s.id]) continue;
    const d = dist2(p.x, p.z, s.x, s.z);
    if (d < bd) {
      bd = d;
      best = s;
    }
  }
  return best;
}

function blue(w: World, u: Unit): void {
  const b = u.brain;
  b.base ??= 'FOLLOW_SQUAD';
  const { role } = u.p;
  const contact = b.lkp !== null && w.now - b.lkp.t < 5;
  b.use = b.seal = false;
  b.suppressLkp = false;

  if (u.core.layer === 1) {
    // Squad mates follow their leader underground, otherwise they climb out.
    const lead = w.leader(BLUE);
    if (lead && lead !== u && lead.core.layer === 1) followLeader(w, u, lead);
    else leaveTunnel(w, u);
    return;
  }

  const patient = nearestDown(w, u);
  if (patient && (role === 'MEDIC' || (gap(u, at(patient)) < 14 && !contact && !medicUp(w)))) {
    u.order = 'TREAT';
    b.crouch = false;
    if (gap(u, at(patient)) > 1.5) moveTo(w, u, at(patient), { run: true, slack: 1.2 });
    else {
      halt(u);
      b.crouch = true;
      b.use = true;
    }
    return;
  }
  if (role === 'POINT_FIGHTER' && !contact) {
    const s = nearestShaft(w, at(u));
    if (s && gap(u, s) < 17) {
      u.order = 'SEAL_SHAFT';
      if (gap(u, s) > 1.7) moveTo(w, u, s, { slack: 1.4 });
      else {
        halt(u);
        b.crouch = true;
        b.seal = true;
      }
      return;
    }
  }
  if (role !== 'MEDIC' && !contact && w.obj.launcherHp > 0 && gap(u, w.map.launcher) < 16 && u.id === closestTo(w, w.map.launcher)) {
    if (gap(u, w.map.launcher) > 2.6) moveTo(w, u, w.map.launcher, { slack: 2.4 });
    else {
      halt(u);
      b.use = true;
    }
    return;
  }

  u.order = b.base;
  const lead = w.leader(BLUE);
  let order: OrderId = b.base;
  let anchor: Point = { x: u.orderX, z: u.orderZ };
  if (order === 'FOLLOW_SQUAD' && lead === u) {
    order = 'ADVANCE_COVER';
    u.order = order;
    anchor = objective(w, at(u));
  }

  if (contact) support(w, u);
  switch (order) {
    case 'FOLLOW_SQUAD':
      if (!lead) break;
      if (lead.core.layer === 1) {
        const s = nearestShaft(w, at(lead));
        if (s && gap(u, s) > 1.4) moveTo(w, u, s, { run: true, slack: 1.2 });
        else if (s) b.use = true;
      } else if (contact && gap(u, at(lead)) < 19) holdCover(w, u, at(lead), 9);
      else followLeader(w, u, lead);
      break;
    case 'ADVANCE_COVER': {
      const a = u.id * 2.4;
      const slot = { x: anchor.x + Math.sin(a) * 3.2, z: anchor.z + Math.cos(a) * 3.2 };
      if (gap(u, slot) < 6) holdCover(w, u, slot, 7);
      else if (contact && Math.floor(w.now / 4 + (u.id % 2)) % 2 === 0) {
        // One half fires while the other half moves.
        halt(u);
        b.crouch = u.supp > 30 || !b.tgtLos || crouchedShot(w, u);
      } else {
        b.crouch = false;
        moveTo(w, u, slot, { hug: true, run: !contact && gap(u, slot) > 25, slack: 2 });
      }
      break;
    }
    case 'HOLD_AND_SUPPRESS':
      holdCover(w, u, anchor, 7);
      b.suppressLkp = role === 'LMG_GUNNER' || u.p.suppressionPower >= 2;
      break;
    case 'OVERWATCH':
      if (gap(u, anchor) > 5) moveTo(w, u, anchor, { hug: true, slack: 3 });
      else {
        halt(u);
        b.crouch = !b.tgtLos || crouchedShot(w, u);
        if (!contact) {
          const o = objective(w, at(u));
          b.look = yawTo(o.x - u.core.x, o.z - u.core.z) + Math.sin(w.now * 0.4 + u.id) * 0.5;
        }
      }
      break;
    default:
      holdCover(w, u, anchor, 7);
  }
  if (role === 'LMG_GUNNER' && contact && u.still > 0.6) b.suppressLkp = true;
}

const medicUp = (w: World): boolean => w.units.some((o) => o.p.role === 'MEDIC' && w.alive(o) && !o.human);
function nearestDown(w: World, u: Unit): Unit | null {
  let best: Unit | null = null;
  let bd = 75;
  for (const o of w.units) {
    if (!o.downed || o.p.faction !== u.p.faction || o.core.layer !== u.core.layer || o.core.y > 1) continue;
    const d = gap(u, at(o));
    if (d < bd) {
      bd = d;
      best = o;
    }
  }
  return best;
}
function closestTo(w: World, p: Point): number {
  let id = 0;
  let bd = Infinity;
  for (const o of w.units) {
    if (o.p.faction !== BLUE || !w.alive(o) || o.human || o.p.role === 'MEDIC' || o.core.layer) continue;
    const d = gap(o, p);
    if (d < bd) {
      bd = d;
      id = o.id;
    }
  }
  return id;
}

/** Role specific help while in contact: grenades, marking, first aid. */
function support(w: World, u: Unit): void {
  const b = u.brain;
  const k = b.lkp!;
  const d = gap(u, k);
  const c = u.core;
  switch (u.p.ability) {
    case 'GL40':
      if (d > 17 && d < 115 && (!b.tgtLos || crowd(w, RED, k) > 1) && w.rng.chance(0.35)) lob(w, u, 'GL40', k, 9);
      break;
    case 'FRAG':
      if (d > 9 && d < 23 && !b.tgtLos && w.rng.chance(0.25)) lob(w, u, 'FRAG', k, 8);
      break;
    case 'SMOKE':
      if (u.supp > 60 && d > 14 && w.rng.chance(0.3)) lob(w, u, 'SMOKE', { x: c.x + (k.x - c.x) * (10 / d), y: 0, z: c.z + (k.z - c.z) * (10 / d), t: w.now }, 0);
      break;
    case 'MARK': {
      const t = w.unit(b.tgt);
      if (t && b.tgtLos && t.visUntil < w.now + 3 && c.abilityT <= 0) {
        b.ability = Math.atan2(t.core.y + 1 - (c.y + eyeHeight(c.crouch)), d);
        b.abilityYaw = yawTo(t.core.x - c.x, t.core.z - c.z);
      }
      break;
    }
    case 'HEAL':
      if (c.abilityT <= 0 && c.abilityN !== 0 && w.units.some((o) => o.p.faction === u.p.faction && w.alive(o) && o.hp < 55 && o.core.layer === c.layer && gap(u, at(o)) < 3.3)) {
        b.ability = 0;
        b.abilityYaw = u.input.yaw;
      }
      break;
    default:
      break;
  }
}
const crowd = (w: World, side: Faction, p: Point): number =>
  w.units.reduce((n, o) => n + (o.p.faction === side && w.alive(o) && w.seen(o) && dist2(o.core.x, o.core.z, p.x, p.z) < 49 ? 1 : 0), 0);

// ---- red behaviour -----------------------------------------------------------------------------------------

/** Where the red side believes the blue squad is: seen units first, then the latest report. */
function blueCentre(w: World): Point {
  let x = 0;
  let z = 0;
  let n = 0;
  for (const o of w.units)
    if (o.p.faction === BLUE && !o.dead && !o.core.layer && w.seen(o)) {
      x += o.core.x;
      z += o.core.z;
      n++;
    }
  if (n) return { x: x / n, z: z / n };
  const p = w.pings[RED];
  return p ?? { x: 0, z: 30 };
}
function closestBlue(w: World, p: Point): number {
  let bd = Infinity;
  for (const o of w.units) if (o.p.faction === BLUE && !o.dead && !o.core.layer) bd = Math.min(bd, dist2(o.core.x, o.core.z, p.x, p.z));
  return Math.sqrt(bd);
}

function relocate(w: World, u: Unit): void {
  const b = u.brain;
  const c = blueCentre(w);
  let best: Post | null = null;
  let bs = Infinity;
  for (const a of w.map.ambushes) {
    if (dist2(a.x, a.z, u.core.x, u.core.z) < 150) continue;
    if (w.units.some((o) => o !== u && o.p.role === 'AT_CELL' && dist2(o.brain.home.x, o.brain.home.z, a.x, a.z) < 60)) continue;
    const s = Math.abs(dist(a.x, a.z, c.x, c.z) - 45) + gap(u, a) * 0.3 + w.rng.next() * 12;
    if (s < bs) {
      bs = s;
      best = a;
    }
  }
  if (best) b.home = best;
  b.mode = 'MOVE';
  b.modeUntil = w.now + 14;
  b.shots = 0;
}

function leaveTunnel(w: World, u: Unit): void {
  const s = nearestShaft(w, at(u));
  if (!s) return;
  if (gap(u, s) > 1.2) moveTo(w, u, s, { run: true, slack: 0.9 });
  else {
    halt(u);
    u.brain.use = true;
  }
}

function red(w: World, u: Unit): void {
  const b = u.brain;
  const contact = b.lkp !== null && w.now - b.lkp.t < 5;
  b.use = b.seal = false;
  b.suppressLkp = false;
  const skill = w.skill[RED];
  switch (u.p.tacticalBehavior) {
    case 'AMBUSH_SHOOT_AND_SCOOT': {
      if (u.core.layer) {
        leaveTunnel(w, u);
        return;
      }
      if (b.mode === 'MOVE') {
        u.order = 'RELOCATE';
        b.crouch = false;
        if (gap(u, b.home) > 1.3 && w.now < b.modeUntil) moveTo(w, u, b.home, { hug: true, run: true, slack: 1 });
        else b.mode = 'WAIT';
        return;
      }
      u.order = 'AMBUSH';
      halt(u);
      b.crouch = true;
      if (!contact) b.look = b.home.yaw;
      const close = contact ? gap(u, b.lkp!) : 99;
      if (b.shots >= 2 || u.supp > 68 || close < 11) relocate(w, u);
      else if (close < 20 && !b.tgtLos) lob(w, u, 'FRAG', b.lkp!, 6);
      return;
    }
    case 'ROOFTOP_OVERWATCH': {
      if (u.core.layer) {
        leaveTunnel(w, u);
        return;
      }
      u.order = 'OVERWATCH';
      halt(u);
      if (!contact) b.look = b.home.yaw + Math.sin(w.now * 0.35 + u.id) * 0.7;
      if (b.shots > 0) {
        b.shots = 0;
        b.modeUntil = w.now + (1.8 + w.rng.next() * 1.8) / skill;
      }
      b.crouch = w.now < b.modeUntil || u.supp > 40 || !b.tgtLos;
      if (u.core.y < 1 && gap(u, b.home) < 40) guard(w, u, contact);
      return;
    }
    case 'OBSERVE_AND_REPORT': {
      if (u.core.layer) {
        leaveTunnel(w, u);
        return;
      }
      u.order = 'OBSERVE';
      halt(u);
      b.crouch = true;
      if (!contact) b.look = b.home.yaw + Math.sin(w.now * 0.3 + u.id * 2) * 0.9;
      const t = w.unit(b.tgt);
      if (t && b.tgtLos) {
        b.onTarget += 0.18;
        if (b.onTarget > 1.4) w.pings[RED] = { x: t.core.x, z: t.core.z, until: w.now + 12 };
      }
      if (u.core.y < 1) guard(w, u, contact);
      return;
    }
    case 'INDIRECT_FIRE': {
      if (u.core.layer) {
        leaveTunnel(w, u);
        return;
      }
      const p = w.pings[RED];
      const l = w.map.launcher;
      u.order = 'INDIRECT_FIRE';
      if (w.obj.launcherHp <= 0) {
        u.order = 'DEFEND';
        guard(w, u, contact);
        return;
      }
      if (gap(u, l) > 11) {
        moveTo(w, u, { x: l.x + (u.id % 2 ? 3 : -3), z: l.z + 2 }, { run: true, slack: 1.5 });
        return;
      }
      // Only one member works the launcher, the other covers the approach.
      const crew = w.units.find((o) => o.p.role === 'ROCKET_TEAM' && w.alive(o) && !o.human && !o.core.layer);
      if (crew === u && p && p.until > w.now && u.core.abilityT <= 0 && !(contact && gap(u, b.lkp!) < 25)) {
        b.ability = 0;
        b.abilityYaw = u.input.yaw;
      } else if (contact && gap(u, b.lkp!) < 60) holdCover(w, u, l, 10);
      else {
        halt(u);
        b.crouch = u.still > 3;
      }
      return;
    }
    default:
      tunnelFighter(w, u, contact);
  }
}

/** Plain infantry defence around the nearest place worth holding. */
function guard(w: World, u: Unit, contact: boolean): void {
  if (contact) holdCover(w, u, at(u), 9);
  else {
    const c = blueCentre(w);
    if (gap(u, c) > 30) moveTo(w, u, c, { hug: true, slack: 24 });
    else halt(u);
  }
}

function tunnelFighter(w: World, u: Unit, contact: boolean): void {
  const b = u.brain;
  const open = nearestShaft(w, at(u));
  if (u.core.layer === 1) {
    u.order = 'AMBUSH';
    if (contact && gap(u, b.lkp!) < 40) {
      b.crouch = true;
      halt(u);
      return;
    }
    if (!open) return;
    const c = blueCentre(w);
    if (b.mode !== 'LURK' || !b.cover || w.now > b.modeUntil + 25) {
      // Come up near the squad but not on top of it.
      let best: Shaft | null = null;
      let bs = Infinity;
      for (const s of w.map.shafts) {
        if (w.obj.sealed[s.id]) continue;
        const d = closestBlue(w, s);
        const v = (d < 9 ? 60 : d > 55 ? d : Math.abs(d - 22)) + dist(s.x, s.z, c.x, c.z) * 0.2 + w.rng.next() * 14;
        if (v < bs) {
          bs = v;
          best = s;
        }
      }
      b.mode = 'LURK';
      b.cover = best ? { x: best.x, z: best.z } : { x: open.x, z: open.z };
      b.modeUntil = w.now + 3 + w.rng.next() * 7;
    }
    if (gap(u, b.cover) > 1.1) {
      b.crouch = false;
      moveTo(w, u, b.cover, { run: true, slack: 0.9 });
    } else {
      halt(u);
      b.crouch = true;
      const d = closestBlue(w, b.cover);
      if (w.now > b.modeUntil && d < 62 && d > 6) {
        b.use = true;
        b.crouch = false;
      } else if (w.now > b.modeUntil + 8) b.cover = null;
    }
    return;
  }
  if (b.mode === 'LURK' || b.mode === '') {
    b.mode = 'STRIKE';
    b.modeUntil = w.now + 15 + w.rng.next() * 10;
    b.cover = null;
  }
  if (b.mode === 'STRIKE' && open && (w.now > b.modeUntil || u.hp < 45 || u.supp > 82)) {
    b.mode = 'RETURN';
    b.modeUntil = w.now + 20;
  }
  if (b.mode === 'RETURN' && open) {
    u.order = 'RELOCATE';
    b.crouch = false;
    if (gap(u, open) > 1.4) moveTo(w, u, open, { run: true, hug: true, slack: 1.1 });
    else {
      halt(u);
      b.use = true;
    }
    if (w.now > b.modeUntil) b.mode = 'STRIKE';
    return;
  }
  u.order = open ? 'AMBUSH' : 'DEFEND';
  if (contact) {
    const d = gap(u, b.lkp!);
    if (d > 8 && d < 22 && !b.tgtLos && w.rng.chance(0.2)) lob(w, u, 'FRAG', b.lkp!, 6);
    holdCover(w, u, at(u), 9);
  } else {
    const c = blueCentre(w);
    if (gap(u, c) > 14) moveTo(w, u, c, { hug: true, slack: 11 });
    else halt(u);
    b.crouch = false;
  }
}

// ---- turning decisions into an Input -----------------------------------------------------------------------

function friendInLine(w: World, u: Unit, yaw: number, d: number): boolean {
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  for (const o of w.units) {
    if (o === u || o.p.faction !== u.p.faction || o.dead || o.core.layer !== u.core.layer) continue;
    const dx = o.core.x - u.core.x;
    const dz = o.core.z - u.core.z;
    const along = dx * fx + dz * fz;
    if (along > 0.4 && along < d && Math.abs(dx * fz - dz * fx) < 0.5 && Math.abs(o.core.y - u.core.y) < 2) return true;
  }
  return false;
}

/** Fire discipline: beyond this distance (metres) these roles stay hidden unless they are being shot at. */
const HOLD_FIRE: Partial<Record<InfantryRole, number>> = { SNIPER: 92, AT_CELL: 52, SPOTTER: 28, TUNNEL_FIGHTER: 48, ROCKET_TEAM: 60 };

export function botInput(w: World, u: Unit): Input {
  const b = u.brain;
  if (u.downed) return idleInput(u.input.yaw);
  if (w.now >= b.think) {
    b.think = w.now + 0.16 + w.rng.next() * 0.05;
    perceive(w, u);
    if (!dodge(w, u)) {
      if (u.p.faction === BLUE) blue(w, u);
      else red(w, u);
    }
  }
  const c = u.core;
  const skill = w.skill[u.p.faction];
  const def = WEAPONS[u.p.weapon];
  let buttons = 0;

  // Desired facing and the offset that models imperfect aim.
  let yaw = b.look;
  let pitch = 0;
  let engage = false;
  const t = b.tgt ? w.unit(b.tgt) : undefined;
  const aimed = t && b.tgtLos ? t : null;
  if (aimed || (b.suppressLkp && b.lkp && w.now - b.lkp.t < 7)) {
    const p = aimed ? { x: aimed.core.x, y: aimed.core.y, z: aimed.core.z } : b.lkp!;
    const h = aimed ? bodyHeight(aimed.core.crouch) * (u.p.weapon === 'AT_LAUNCHER' ? 0.25 : 0.72) : 1.1;
    const d = Math.max(0.5, dist(p.x, p.z, c.x, c.z));
    if (w.now >= b.errAt) {
      b.errAt = w.now + 0.3;
      const moving = aimed ? Math.min(1, Math.hypot(aimed.core.vx, aimed.core.vz) / 4) : 0;
      const miss = (1.35 * Math.exp(-b.onTarget / 0.9) + 0.22 + d * 0.0042 + moving * 0.38 + (u.supp / 100) * 1.4 + (aimed ? 0 : 0.8)) / skill;
      b.errY = (w.rng.gauss() * miss) / d;
      b.errP = (w.rng.gauss() * miss * 0.6) / d;
    }
    if (aimed) b.onTarget += DT;
    yaw = yawTo(p.x - c.x, p.z - c.z) + b.errY;
    pitch = Math.atan2(p.y + h - (c.y + eyeHeight(c.crouch)), d) + b.errP;
    engage = w.now >= b.reactAt && (d < (HOLD_FIRE[u.p.role] ?? Infinity) || w.now - u.hurtAt < 4);
  } else if (b.path && b.pi * 2 < b.path.length) yaw = yawTo(b.path[b.pi * 2]! - c.x, b.path[b.pi * 2 + 1]! - c.z);
  if (b.ability !== null) {
    yaw = b.abilityYaw;
    pitch = b.ability;
  }
  const turn = (aimed ? 5.5 : 4) * DT;
  const dy = angDiff(yaw, u.input.ay);
  const ny = u.input.ay + clamp(dy, -turn, turn);
  const np = u.input.ap + clamp(pitch - u.input.ap, -turn, turn);

  if (b.ability !== null && Math.abs(angDiff(b.abilityYaw, ny)) < 0.03 && Math.abs(b.ability - np) < 0.03) {
    if (!(c.prevB & BTN.ABILITY)) buttons |= BTN.ABILITY;
    b.ability = null;
  } else if (engage && Math.abs(dy) < 0.12 && c.ammo > 0 && c.reloadT <= 0 && w.now >= b.pauseUntil) {
    const p = aimed ?? null;
    const d = p ? dist(p.core.x, p.core.z, c.x, c.z) : 60;
    const tooClose = def.projectile && d < 9;
    if (!tooClose && !friendInLine(w, u, ny, d)) {
      const single = u.p.rpm <= 120;
      if (w.now > b.burstEnd) b.burstEnd = w.now + (u.p.weapon === 'LMG' ? 0.7 + w.rng.next() * 0.7 : 0.22 + w.rng.next() * 0.3);
      if (c.fireT <= 0) {
        buttons |= BTN.FIRE;
        if (single) {
          b.shots++;
          b.pauseUntil = w.now + (0.9 + w.rng.next() * 0.9) / skill;
        }
      }
      if (!single && w.now + DT > b.burstEnd) {
        b.pauseUntil = w.now + (0.35 + w.rng.next() * 0.55) / skill;
        b.burstEnd = 0;
      }
    }
  }
  if (c.ammo === 0 || (!aimed && c.ammo < u.p.magazine * 0.4)) buttons |= c.prevB & BTN.RELOAD ? 0 : BTN.RELOAD;
  if (aimed && !b.path) buttons |= BTN.ADS;
  if (b.crouch) buttons |= BTN.CROUCH;
  if (b.use) buttons |= BTN.USE;
  if (b.seal) buttons |= BTN.SEAL;

  // Path following with a little separation so the squad does not stack.
  let wx = 0;
  let wz = 0;
  if (b.path) {
    while (b.pi * 2 < b.path.length && dist2(b.path[b.pi * 2]!, b.path[b.pi * 2 + 1]!, c.x, c.z) < 0.36) b.pi++;
    if (b.pi * 2 >= b.path.length) b.path = null;
    else {
      const dx = b.path[b.pi * 2]! - c.x;
      const dz = b.path[b.pi * 2 + 1]! - c.z;
      const l = Math.hypot(dx, dz) || 1;
      wx = dx / l;
      wz = dz / l;
      if (w.now > b.stuckAt) {
        if (b.stuckAt && dist2(b.sx, b.sz, c.x, c.z) < 0.09) {
          b.path = null;
          b.goal = null;
          b.nextPath = 0;
          b.cover = null;
          wx = w.rng.next() * 2 - 1;
          wz = w.rng.next() * 2 - 1;
        }
        b.sx = c.x;
        b.sz = c.z;
        b.stuckAt = w.now + 1.1;
      }
    }
  } else b.stuckAt = 0;
  for (const o of w.units) {
    if (o === u || o.dead || o.core.layer !== c.layer) continue;
    const d2 = dist2(o.core.x, o.core.z, c.x, c.z);
    if (d2 > 1.1 || d2 < 1e-6) continue;
    const l = Math.sqrt(d2);
    const k = (1.05 - l) * 0.8;
    wx += ((c.x - o.core.x) / l) * k;
    wz += ((c.z - o.core.z) / l) * k;
  }
  const s = Math.sin(ny);
  const k = Math.cos(ny);
  let mz = -s * wx - k * wz;
  let mx = k * wx - s * wz;
  const ml = Math.hypot(mx, mz);
  if (ml > 1) {
    mx /= ml;
    mz /= ml;
  }
  if (b.run && !aimed && mz > 0.6 && !b.crouch) buttons |= BTN.SPRINT;
  if (c.deployed && b.path && !(c.prevB & BTN.ABILITY)) buttons |= BTN.ABILITY;
  if (u.p.ability === 'DEPLOY' && !c.deployed && aimed && !b.path && u.still > 0.8 && c.abilityT <= 0 && !(c.prevB & BTN.ABILITY)) buttons |= BTN.ABILITY;
  return { seq: 0, mx, mz, yaw: ny, ay: ny, ap: np, b: buttons, vt: w.tick };
}
