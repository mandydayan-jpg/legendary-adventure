import * as THREE from 'three';
import { between, gaze, gazeOf } from '../shared/aim.ts';
import type { Kit, RoleId, WeaponId } from '../shared/arsenal.ts';
import { CHARGE, GRENADES, kitOf, ROLES, SHELLS, SIGHTS, WEAPONS } from '../shared/arsenal.ts';
import type { Climb } from '../shared/climb.ts';
import { climbAt, posture } from '../shared/climb.ts';
import type { Input } from '../shared/core.ts';
import { BTN, CMD, DT, eyeHeight, idleInput, spreadOf, wayOver } from '../shared/core.ts';
import type { DoorHint, Fighter, GameEvent } from '../shared/game.ts';
import { Game } from '../shared/game.ts';
import { clamp, lerp } from '../shared/math.ts';
import { FIRING_LINE, START } from '../shared/outskirts.ts';
import { BURN_SEC, ENGINE_HITS_TO_BURN, STAGE, STAGE_NAMES } from '../shared/vehicles.ts';
import type { Vehicle, Village } from '../shared/village.ts';
import type { Action, Controls } from './input.ts';
import type { Armoury } from './render/armoury.ts';
import type { Loader } from './render/assets.ts';
import type { Cars } from './render/cars.ts';
import { Climber } from './render/climber.ts';
import { DoorView } from './render/doors.ts';
import type { Engine } from './render/engine.ts';
import type { ViewModel } from './render/viewmodel.ts';
import { FIRST, Seat } from './seat.ts';
import type { Settings } from './settings.ts';
import { saveSettings } from './settings.ts';
import { flag, h, svg } from './ui/dom.ts';
import type { HudView, Tip } from './ui/hud.ts';
import { Hud, touchButtons } from './ui/hud.ts';
import { ICON } from './ui/icons.ts';
import type { Place } from './ui/menu.ts';
import { fullscreen, hourText, Menu } from './ui/menu.ts';
import type { Facts } from './ui/status.ts';
import { Status } from './ui/status.ts';

const RAD = Math.PI / 180;
/** Where the menu can put the player: x, z, and the view in degrees to the left of north. */
export const PLACE_AT: Readonly<Record<Place, readonly [number, number, number]>> = {
  range: [FIRING_LINE.x, FIRING_LINE.z, -90], south: [START.x, START.z, 0], square: [0, 24, 0], alley: [-3.2, 70, 25], dunes: [70, 205, 38],
};
/** Vertical angle of view in the seat of a vehicle, degrees. */
const SEAT_FOV = 66;
/** The closest thing that is drawn, metres: walls stay a body's width away, on the way over a wall the eye comes closer to it. */
const NEAR = { walk: 0.12, climb: 0.05 } as const;
/** Resolution scales, from full to coarse. */
const SCALES = [1, 0.85, 0.72, 0.61, 0.5] as const;
/** Push of one round on the weapon in the hands. */
const PUSH: Partial<Record<WeaponId, number>> = { M4: 1, M4_LAUNCHER: 1, NEGEV: 0.9, MAG: 1.35 };
const TIER_KEY = 'kav-maga/tier/1';
const toward = (v: number, to: number, rate: number, dt: number): number => v + (to - v) * (1 - Math.exp(-rate * dt));
const step = (v: number, to: number, by: number): number => (v < to ? Math.min(to, v + by) : Math.max(to, v - by));

/** Lower quality that this device needed last time, if any. */
export function rememberedTier(): number | null {
  try {
    const t = localStorage.getItem(TIER_KEY);
    return t === null ? null : Number(t);
  } catch {
    return null;
  }
}
export function rememberTier(t: number | null): void {
  try {
    if (t === null) localStorage.removeItem(TIER_KEY);
    else localStorage.setItem(TIER_KEY, String(t));
  } catch {
    // Without storage the device is measured again next time.
  }
}

export interface Parts {
  root: HTMLElement;
  engine: Engine;
  village: Village;
  view: ViewModel;
  cars: Cars;
  store: Armoury;
  carFiles: Loader;
  settings: Settings;
  controls: Controls;
  gpu: string;
}

/** The running game: steps the rules, moves the camera, tells the picture and the displays what happened. */
export class Play {
  readonly game: Game;
  readonly me: Fighter;
  readonly seat: Seat;
  readonly menu: Menu;
  readonly hud: Hud;
  readonly status = new Status();
  playing = false;
  private readonly p: Parts;
  private readonly e: Engine;
  private readonly c: Controls;
  private readonly s: Settings;
  private readonly thumbs = touchButtons();
  private readonly pane = h('div.status-pane');

  private last = 0;
  private spare = 0;
  /** Eye of the player one step ago, for smooth movement between two steps. */
  private readonly before = gaze();
  private adsBefore = 0;
  /** What the picture shows right now: eye, direction with recoil and all, and how far the sight is up. */
  private readonly view = gaze();
  private shownAds = 0;
  private stride = 0;
  private pace = 0;
  /** Shock wave of a blast on the view: strength, and the angles in this picture. */
  private shake = 0;
  private readonly jolt = { yaw: 0, pitch: 0, roll: 0 };
  private fallen = 0;
  private clock = 0;
  private lastYaw = 0;
  private lastPitch = 0;

  private aimed = 0;
  private wantAim = false;
  private wanted: Kit | null = null;
  private changing = false;
  private stow = 0;

  private used = false;
  /** This press of the action key was for a vehicle: the rules must not see it any more until it is let go. */
  private spent = false;
  private turn = 0;
  private readonly doors: DoorView;
  private door: DoorHint | null = null;
  /** What the jump key would climb right now, and how often the player has done it: after a few times the hint stays away. */
  private wall: Climb | null = null;
  private climbs = 0;
  private climber: Climber | null = null;
  /** The climb in this picture, its time one step ago and now. */
  private readonly over: { p: Climb | null; a: number; b: number } = { p: null, a: 0, b: 0 };
  private readonly pose = posture();
  /** Share of the climb that is done, 0-1. */
  private done = 0;
  private near: { v: Vehicle; free: boolean } | null = null;
  private landing: { x: number; y: number; z: number; yaw: number } | null = null;
  private sat = 0;
  private hitCar = -1;

  private ms = 16.7;
  /** Seconds in which pictures took too long, or were done early. */
  private slow = 0;
  private fast = 0;
  /** Step of SCALES in use, how often each one was too slow, and the time per picture before the last change. */
  private level = 0;
  private readonly failed = SCALES.map(() => 0);
  private was = 0;
  private wait = 0;
  /** Coarser pictures are not faster here: the limit is somewhere else, for example a screen that only shows 30 pictures. */
  private bound = false;
  private told = false;
  private shown = 0;

  constructor(p: Parts) {
    this.p = p;
    this.e = p.engine;
    this.c = p.controls;
    this.s = p.settings;
    const { root, village, settings: s } = p;
    this.game = new Game(village, (Date.now() & 0xffff) + 1);
    this.game.home = { ...START };
    this.me = this.game.addBlue(s.role, 'אני', START.x, START.z, START.yaw);
    this.game.equip(this.me, kitOf(s.role, s.sights[s.role]), s.role);
    this.game.events = [];
    this.seat = new Seat(this.e, village, this.game, p.cars.list, p.carFiles, p.store);
    this.hud = new Hud(root);
    this.doors = new DoorView(this.e, village.doors.list);
    this.e.scene.add(this.doors.group);
    this.e.shadows.scene.add(this.doors.shadows);
    void p.store.arms().then((set) => (this.climber = new Climber(this.e, set, p.view.u.uProbe)));
    const button = (icon: keyof typeof ICON, label: string, run: () => void): HTMLElement => h('button', { type: 'button', 'aria-label': label, onclick: run }, svg(ICON[icon]));
    root.append(this.thumbs.root, h('div.corner', {}, button('menu', 'תפריט', () => this.act('menu')), button('status', 'סטטוס והתקדמות', () => this.act('status')), button('full', 'מסך מלא', () => fullscreen())), this.pane);
    this.menu = new Menu(root, s, { changed: () => this.changed(), go: (to) => this.go(to), enter: () => this.enter(), aim: (on) => (this.wantAim = on), reset: () => this.reset(), quality: () => this.reload() }, this.status.root);
    this.c.onAction = (a) => this.act(a);
    this.c.onRelease = () => this.playing && this.open();
    addEventListener('resize', () => this.resize());
    this.changed();
    this.arrive(START.yaw);
    this.menu.toggle(true, false);
  }

  start(): void {
    this.last = performance.now();
    this.p.engine.r.setAnimationLoop((now) => this.frame(now));
    void this.seat.prepare(0);
  }
  stop(): void {
    this.p.engine.r.setAnimationLoop(null);
  }
  resize(): void {
    const { root } = this.p;
    this.e.resize(root.clientWidth, root.clientHeight, devicePixelRatio);
  }

  // ---------------------------------------------------------------- choices
  private changed(): void {
    const { s, e, game, me } = this;
    e.hour = game.hour = s.hour;
    e.weather = game.weather = s.weather;
    e.rain = s.weather === 'RAIN' ? 1 : 0;
    this.c.sensitivity = s.sensitivity;
    this.c.useKey = `Key${s.useKey}`;
    const kit = kitOf(s.role, s.sights[s.role]);
    if (me.role !== s.role || me.kit.sight !== kit.sight) {
      game.equip(me, kit, s.role);
      this.wanted = kit;
    }
    saveSettings(s);
  }
  private reload(): void {
    rememberTier(null);
    location.reload();
  }
  private take(role: RoleId): void {
    this.s.role = role;
    this.changed();
    this.hud.say(ROLES.find((r) => r.id === role)!.name);
  }
  private nextSight(): void {
    const { s } = this;
    const { sights, name } = ROLES.find((r) => r.id === s.role)!;
    if (sights.length < 2) {
      this.hud.say(`ל${name} יש כוונת אחת: ${SIGHTS[sights[0]!].name}`);
      return;
    }
    const at = sights.indexOf(this.me.kit.sight);
    s.sights[s.role] = sights[(at + 1) % sights.length]!;
    this.changed();
    this.hud.say(SIGHTS[s.sights[s.role]!].name);
  }

  private act(a: Action): void {
    const { hud, me, c } = this;
    if (a === 'menu') {
      if (!this.playing) return;
      if (this.menu.open) this.enter();
      else this.open();
      return;
    }
    if (a === 'status') {
      if (this.menu.open) {
        this.menu.show('state');
        return;
      }
      const on = !this.pane.classList.contains('on');
      if (on) this.pane.append(this.status.root);
      this.pane.classList.toggle('on', on);
      this.shown = 0;
      return;
    }
    if (a === 'night') {
      this.s.hour = this.s.hour > 6 && this.s.hour < 18 ? 22 : 12;
      this.changed();
      hud.say(`השעה ${hourText(this.s.hour)}`);
      return;
    }
    // The hands are busy inside of a vehicle.
    if (this.seat.phase !== 'walk' || !me.alive) return;
    if (a.startsWith('role')) this.take(ROLES[Number(a.slice(4)) - 1]!.id);
    else if (a === 'sight') this.nextSight();
    else if (a === 'nade') {
      const n = (me.core.nade + 1) % GRENADES.length;
      c.command(CMD.FRAG + n);
      hud.say(GRENADES[n]!.name);
    } else if (a === 'shell' && me.kit.launcher) {
      const n = (me.core.shellSel + 1) % SHELLS.length;
      c.command(CMD.HE + n);
      hud.say(SHELLS[n]!.name);
    } else if (a === 'trigger' && me.kit.charges) {
      c.command(me.core.trigger ? CMD.TIMER : CMD.REMOTE);
      hud.say(me.core.trigger ? `טיימר של ${CHARGE.timerSec} שניות` : 'הפעלה מרחוק');
    } else if (a === 'detonate') c.command(CMD.DETONATE);
    else if (a === 'person') hud.say('[NOT IMPLEMENTED] מבט מגוף שלישי: דמות החייל עוד לא נבנתה', 2.4);
  }

  /** From the menu into the field. Called from a click or a key, so the mouse may be taken. */
  private enter(): void {
    this.playing = true;
    this.menu.toggle(false, true);
    this.p.root.classList.add('playing');
    this.p.root.focus({ preventScroll: true });
    this.c.enabled = true;
    this.c.capture();
    if (this.c.touch && !document.fullscreenElement) fullscreen(false);
  }
  private open(): void {
    this.c.enabled = false;
    this.c.release();
    this.pane.classList.remove('on');
    this.p.root.classList.remove('playing');
    this.menu.toggle(true, true);
  }
  private go(to: Place): void {
    const [x, z, deg] = PLACE_AT[to];
    this.seat.leave();
    this.sitting(false);
    this.game.place(this.me, x, z, deg * RAD);
    this.arrive(deg * RAD);
    this.walk(DT);
    this.e.warm(x, z);
    this.e.post.cut();
  }
  /** The village as it was at the beginning: doors closed, breaches, glass, vehicles and targets whole. */
  private reset(): void {
    const { x, z } = this.me.core;
    const seated = this.seat.phase !== 'walk';
    this.seat.leave();
    this.sitting(false);
    this.game.restore();
    for (const b of this.p.village.breaches) this.e.setPanel(b.id, true);
    // Someone who stands in a doorway or in a vehicle is put back at the beginning.
    const at = this.game.floor(x, z);
    if (seated || this.game.coll.blocked(x, at, z, 0.3, 1.8)) this.go('south');
    this.hud.say('הכפר אופס: כל הדלתות סגורות');
  }
  /** The player stands somewhere new at once: nothing may slide there. */
  private arrive(yaw: number): void {
    this.keep();
    this.c.yaw = this.lastYaw = yaw;
    this.c.pitch = this.lastPitch = 0;
    this.fallen = this.shake = 0;
  }
  private keep(): void {
    const { core } = this.me;
    gazeOf(core, this.before);
    this.adsBefore = core.ads;
    this.over.p = core.climb;
    this.over.a = this.over.b = core.climbT;
  }

  // ---------------------------------------------------------------- one picture
  private frame(now: number): void {
    const real = now - this.last;
    this.last = now;
    const dt = clamp(real / 1000, 0.001, 0.1);
    this.measure(real);
    const running = this.playing && !this.menu.open;
    this.c.enabled = running;
    this.c.update(dt);
    this.clock += dt;
    this.quake(dt);
    if (running) {
      this.spare = Math.min(this.spare + dt, DT * 5);
      while (this.spare >= DT) {
        this.spare -= DT;
        // The picture that follows shows this share of the last step. A round of that step leaves from the eye as it is seen there.
        this.tick(this.spare < DT ? this.spare / DT : 1);
      }
    }
    this.wetness(dt);
    this.weapon(dt);
    if (this.seat.phase === 'seat') Seat.limit(this.c);
    const phase = this.seat.update(running ? dt : 0, this.turn, this.c.yaw, this.c.pitch);
    if (phase === 'seat') {
      this.c.yaw = 0;
      this.c.pitch = FIRST;
      this.sat = 0;
    } else if (phase === 'walk') this.out();
    if (this.seat.phase === 'walk') this.walk(dt);
    else this.sit(dt);
    this.hands(dt);
    this.damage();
    this.doors.update(this.e.camera.position, this.spare / DT);
    this.p.cars.update();
    this.seat.draw(dt);
    this.e.render(dt);
    this.display(dt);
  }

  /** A blast shakes the view. Set once for the picture and for the steps before it, so rounds go where the sight is even then. */
  private quake(dt: number): void {
    this.shake = toward(this.shake, 0, 5, dt);
    const t = this.clock;
    const j = this.shake * 0.03;
    this.jolt.yaw = Math.sin(t * 39 + 1) * j;
    this.jolt.pitch = Math.sin(t * 47) * j;
    this.jolt.roll = Math.sin(t * 31) * j * 0.7;
  }

  private tick(share: number): void {
    const { game: g, me, seat, c, jolt } = this;
    this.keep();
    let i: Input = c.sample();
    i.yaw += jolt.yaw;
    i.pitch += jolt.pitch;
    i.share = share;
    // Nothing is fired or aimed while the hands change the weapon or the sight.
    if (this.stow > 0.1) i.b &= ~(BTN.FIRE | BTN.ADS);
    const use = (i.b & BTN.USE) !== 0;
    const pressed = use && !this.used;
    this.used = use;
    if (!use) this.spent = false;
    this.turn = 0;
    this.near = this.door = this.wall = null;
    if (seat.phase === 'walk') {
      const { core } = me;
      const free = me.alive && !core.air && !core.climb;
      // One key for everything: a door in reach comes first, then a place for a charge, then a vehicle.
      this.door = g.doorHint(me);
      if (free && !this.door && !g.useHint(me)?.can) this.near = seat.door(core.x, core.z, i.yaw);
      if (this.near && pressed) {
        this.spent = true;
        this.getIn(this.near);
      }
      if (free && !this.door && !this.near && core.climbRest <= 0) this.wall = wayOver(core, i, Game.mods(me), WEAPONS[me.kit.weapon].weightKg, g.coll);
      if (g.tick % 15 === 0) this.approach();
    } else {
      this.turn = -i.mx;
      if (seat.phase === 'seat') {
        if (i.mz && this.sat > 1) this.hud.say('[NOT IMPLEMENTED] נהיגה: ההגה מסתובב, הרכב עומד', 1.2);
        if (pressed) {
          this.spent = true;
          this.getOut();
        }
      }
    }
    if (this.spent) i.b &= ~BTN.USE;
    if (seat.phase !== 'walk') i = idleInput(me.yaw);
    g.events = [];
    g.step((f) => (f === me ? i : idleInput(f.yaw)));
    this.climbed();
    for (const q of g.events) this.on(q);
    if (!me.alive && seat.phase !== 'walk') {
      seat.leave();
      this.sitting(false);
    }
  }
  /** Times of the climb for the pictures of this step: one that has begun starts at its beginning, one that is over runs to its end. */
  private climbed(): void {
    const { over, me: { alive, core: c } } = this;
    if (!alive) {
      over.p = null;
      return;
    }
    if (c.climb && c.climb !== over.p) {
      over.p = c.climb;
      over.a = 0;
      this.climbs++;
    }
    over.b = c.climb ? c.climbT : over.p ? (c.climbBack ? 0 : over.p.sec) : 0;
  }

  // ---------------------------------------------------------------- vehicles
  /** The cabin of a vehicle is built when someone comes close to it. */
  private approach(): void {
    const { x, z } = this.me.core;
    let best: Vehicle | null = null;
    let bestD = 9;
    for (const v of this.p.village.vehicles) {
      const d = Math.hypot(v.x - x, v.z - z);
      if (d < bestD && this.game.vehicles[v.id]!.stage < STAGE.FIRE) {
        best = v;
        bestD = d;
      }
    }
    if (best) void this.seat.prepare(best.id);
  }
  private getIn({ v, free }: { v: Vehicle; free: boolean }): void {
    if (this.game.vehicles[v.id]!.stage >= STAGE.FIRE) this.hud.say('הרכב בוער, אי אפשר להיכנס');
    else if (!free) this.hud.say('אין מקום לפתוח את הדלת');
    else if (this.seat.enter(v)) this.sitting(true);
    else this.hud.say(this.seat.problem || 'הדלת נפתחת, עוד רגע');
  }
  private getOut(): void {
    this.landing = this.seat.exit(eyeHeight(0));
    if (!this.landing) this.hud.say('אין מקום לצאת, הדלת חסומה');
  }
  /** Both feet are back on the ground. */
  private out(): void {
    const q = this.landing;
    if (q) {
      this.c.crouch = false;
      this.me.core.crouch = 0;
      this.game.place(this.me, q.x, q.z, q.yaw, q.y);
      this.arrive(q.yaw);
    }
    this.landing = null;
    this.sitting(false);
  }
  private sitting(on: boolean): void {
    this.p.root.classList.toggle('seated', on);
    this.sat = 0;
  }
  /** Paint and glass of vehicles that burn. */
  private damage(): void {
    for (const q of this.game.vehicles) this.p.cars.list[q.id]!.burnt = q.stage === STAGE.BURNT ? 1 : q.stage === STAGE.FIRE ? q.t / BURN_SEC : 0;
  }

  // ---------------------------------------------------------------- camera and weapon
  private hipFov(): number {
    const { aspect } = this.e.camera;
    // Upright phones get at least 46 degrees to the sides.
    return aspect >= 1 ? this.s.fov : Math.min(84, Math.max(this.s.fov, (2 * Math.atan(Math.tan(23 * RAD) / aspect)) / RAD));
  }
  private walk(dt: number): void {
    const { me, e, c, view, jolt } = this;
    const q = me.core;
    const k = this.spare / DT;
    // The same eye that the rules use, at the moment between two steps that this picture shows.
    between(this.before, gazeOf(q, NOW), k, view);
    view.yaw += c.yaw + jolt.yaw;
    view.pitch = clamp(c.pitch + jolt.pitch + view.pitch, -1.5, 1.5);
    this.fallen = toward(this.fallen, me.alive ? 0 : 1, 6, dt);
    const ads = this.menu.open ? this.aimed : lerp(this.adsBefore, q.ads, k);
    const speed = Math.hypot(q.vx, q.vz);
    this.pace = toward(this.pace, q.air || q.climb || !this.playing ? 0 : Math.min(1.5, speed / 4.2), 8, dt);
    this.stride += dt * (q.sprint ? 9.6 : 5.2 + speed * 0.95);
    const w = this.stride;
    // Steps are felt from the hip only. Through the sight the camera is exactly the eye of the rules.
    const sway = (this.s.sway ? 1 : 0) * this.pace * (1 - ads);
    const side = Math.sin(w) * 0.013 * sway;
    // On the way over a wall the head follows the body, and the hands take hold of the wall.
    const { over, pose } = this;
    this.done = over.p ? clamp(lerp(over.a, over.b, k) / over.p.sec, 0, 1) : 0;
    if (over.p) climbAt(over.p, this.done, pose);
    else pose.pitch = pose.roll = pose.hands = 0;
    const cam = e.camera;
    cam.near = over.p ? NEAR.climb : NEAR.walk;
    cam.position.set(view.x + Math.cos(view.yaw) * side, view.y - (1 - Math.abs(Math.cos(w))) * 0.02 * sway, view.z - Math.sin(view.yaw) * side);
    cam.rotation.order = 'YXZ';
    cam.rotation.set(clamp(view.pitch + pose.pitch, -1.5, 1.5), view.yaw, Math.sin(w) * 0.0035 * sway + jolt.roll + pose.roll + this.fallen * 0.9);
    const hip = this.hipFov();
    cam.fov = this.p.view.fov(hip, ads);
    c.zoom = Math.tan((cam.fov * RAD) / 2) / Math.tan((hip * RAD) / 2);
    this.shownAds = ads;
    this.climber?.update(over.p, pose.hands, cam);
  }

  private sit(dt: number): void {
    this.sat += dt;
    const cam = this.e.camera;
    const wide = cam.aspect >= 1 ? SEAT_FOV : 84;
    cam.fov = lerp(this.hipFov(), wide, this.seat.share);
    this.c.zoom = 1;
    this.shownAds = 0;
  }

  /** Another weapon or sight is taken while the hands are out of the picture. */
  private weapon(dt: number): void {
    const { view } = this.p;
    const { phase } = this.seat;
    // Both hands are needed for a high wall, until the chest is above it.
    const pull = this.over.p?.high === true && this.pose.hands > (this.done < 0.4 ? 0.02 : 0.9);
    const down = this.wanted !== null || this.changing || !this.me.alive || pull || (phase !== 'walk' && !(phase === 'exit' && this.seat.t > 1.25));
    this.stow = step(this.stow, down ? 1 : 0, dt / (down ? 0.2 : 0.32));
    if (this.stow < 1 || !this.wanted || this.changing) return;
    const kit = this.wanted;
    this.wanted = null;
    this.changing = true;
    view.equip(kit).catch((err: unknown) => this.hud.say(`הנשק לא נטען: ${String(err)}`, 4)).finally(() => (this.changing = false));
  }
  private hands(dt: number): void {
    const { me, c, p: { view }, e } = this;
    const q = me.core;
    view.light(dt);
    this.aimed = step(this.aimed, this.menu.open && this.wantAim ? 1 : 0, dt / 0.24);
    view.visible = this.stow < 1;
    view.hipFov = e.camera.aspect >= 1 ? 52 : 78;
    if (this.stow < 1)
      view.update(dt, {
        ads: this.shownAds, sprint: q.sprint === 1 && Math.hypot(q.vx, q.vz) > 1, crouch: q.crouch === 1, air: q.air, speed: this.menu.open ? 0 : Math.hypot(q.vx, q.vz),
        turnX: (c.yaw - this.lastYaw) / dt, turnY: (c.pitch - this.lastPitch) / dt, suppression: me.supp, stow: this.stow, over: this.over.p && !this.over.p.high ? this.pose.hands : 0,
      });
    this.lastYaw = c.yaw;
    this.lastPitch = c.pitch;
    const { fx } = e.post;
    fx.ads = this.stow < 1 ? this.shownAds : 0;
    if (this.stow >= 1) fx.scope = 0;
    fx.cabin = this.seat.share;
    fx.suppression = me.supp / 100;
    fx.hurt = me.alive ? clamp(1 - me.hp / 100, 0, 1) : 1;
    fx.flash = me.stun > 0 ? clamp(me.stun / me.stunMax, 0, 1) ** 1.4 : 0;
  }
  /** Streets get wet within a few seconds of rain and dry slowly. */
  private wetness(dt: number): void {
    this.e.wet = toward(this.e.wet, this.e.rain, this.e.rain ? 0.8 : 0.25, dt);
  }

  // ---------------------------------------------------------------- what happened
  private on(q: GameEvent): void {
    const { hud, me, e, game: g } = this;
    const { view } = this.p;
    const cam = e.camera.position;
    switch (q.t) {
      case 'shot':
      case 'launch': {
        if (q.id !== me.id) break;
        const big = q.t === 'launch';
        view.shot(big ? 2.4 : (PUSH[q.weapon] ?? 1), me.core.ads);
        const m = (view.piece('body') && GUN_MUZZLE[me.kit.weapon]) ?? [0, 0, -0.5];
        const at = view.worldPoint(m, AT);
        e.flash(at.x, at.y, at.z, [1, 0.7, 0.4], big ? 5 : 8, 15, 0.06);
        break;
      }
      case 'target':
        hud.hit(0);
        hud.event(g.time, `מטרה ב-${q.range} מטר: פגיעה`, 'BLUE');
        break;
      case 'blood':
        if (q.id === me.id) hud.hurtFrom(Math.atan2(q.dx, q.dz));
        break;
      case 'down':
        if (q.id === me.id) hud.event(g.time, 'נפגעת, חזרה לנקודת הפתיחה', 'RED');
        break;
      case 'spawn':
        if (q.id === me.id) this.arrive(me.yaw);
        break;
      case 'land':
        if (q.id === me.id) view.landed(q.hard);
        break;
      case 'empty':
        if (q.id === me.id) hud.say('המחסנית ריקה');
        break;
      case 'breach':
        e.setPanel(q.id, false);
        hud.event(g.time, q.kind === 'DOOR' ? 'נפתח מעבר: דלת נעולה' : 'נפתח מעבר: קיר חלש', 'BLUE');
        break;
      case 'placed':
        hud.event(g.time, q.trigger ? 'מטען הוצמד, ממתין להפעלה מרחוק' : `מטען הוצמד, ${CHARGE.timerSec} שניות`, 'BLUE');
        break;
      case 'beep':
        e.flash(q.x, q.y, q.z, [1, 0.1, 0.05], q.last ? 5 : 2.5, 6, 0.12);
        break;
      case 'boom': {
        const d = Math.hypot(q.x - cam.x, q.y - cam.y, q.z - cam.z);
        const loud = q.kind === 'STUN' ? 0.35 : 1;
        this.shake = Math.max(this.shake, loud * clamp(1.15 - d / 34, 0, 1));
        e.flash(q.x, q.y + 0.4, q.z, q.kind === 'STUN' ? [1, 1, 1] : [1, 0.62, 0.3], q.kind === 'STUN' ? 160 : 90, 42, 0.2);
        break;
      }
      case 'engine':
        this.hitCar = q.id;
        if (q.hits === 1 || q.hits % 10 === 0) hud.event(g.time, `מכסה מנוע, רכב ${q.id + 1}: ${q.hits} / ${ENGINE_HITS_TO_BURN}`);
        break;
      case 'vehicle':
        this.hitCar = q.id;
        hud.event(g.time, `רכב ${q.id + 1}: ${STAGE_NAMES[q.stage]} (מכסה מנוע ${Math.min(q.hits, ENGINE_HITS_TO_BURN)} / ${ENGINE_HITS_TO_BURN})`, q.stage >= STAGE.FIRE ? 'RED' : '');
        break;
      default:
        break;
    }
  }

  // ---------------------------------------------------------------- displays
  private tip(): Tip | null {
    const key = this.s.useKey;
    if (this.seat.phase === 'seat') return this.sat < 7 ? { key, text: `יציאה מהרכב. ${this.c.touch ? 'הג\'ויסטיק מסובב' : 'A ו-D מסובבים'} את ההגה` } : null;
    if (this.seat.phase !== 'walk') return null;
    const { door, near, wall, me } = this;
    if (door) return { key, text: door.open ? 'סגירת הדלת' : me.core.crouch ? 'פתיחת הדלת בשקט' : 'פתיחת הדלת' };
    if (near && this.game.vehicles[near.v.id]!.stage < STAGE.FIRE) return near.free ? { key, text: 'כניסה לרכב' } : { text: 'דלת הנהג חסומה', bad: true };
    if (wall && this.climbs < 4) return { key: 'רווח', text: `${wall.high ? 'טיפוס על הקיר' : 'מעבר מעל הקיר'}${wall.quiet ? ' בשקט' : ''}` };
    return null;
  }
  private display(dt: number): void {
    const { me, hud, game: g, e, c, thumbs } = this;
    const cam = e.camera;
    const seated = this.seat.phase !== 'walk';
    const hint = seated ? null : g.useHint(me);
    const spread = spreadOf(me.core, me.kit, Game.mods(me));
    const v: HudView = { fov: cam.fov, height: this.p.root.clientHeight, spread, hint, touch: c.touch, use: this.s.useKey, tip: this.tip() };
    cam.getWorldDirection(AT);
    hud.update(dt, g, me, v, Math.atan2(-AT.x, -AT.z));
    hud.showStick(c.stick);
    g.targets.forEach((t, i) => e.scatter.fold(i, t.down, cam.position));
    this.p.root.classList.toggle('is-touch', c.touch);
    if (c.touch) {
      const car = seated || this.near !== null;
      flag(thumbs.launcher, 'gone', !me.kit.launcher);
      flag(thumbs.use, 'gone', !car && !this.door && !hint?.can);
      thumbs.use.dataset.kind = car ? 'vehicle' : this.door ? 'leaf' : 'charge';
      flag(thumbs.jump, 'held', this.wall !== null);
      flag(thumbs.detonate, 'gone', !g.placed.some((q) => q.by === me.id && q.t < 0));
      flag(thumbs.crouch, 'held', c.crouch);
      flag(thumbs.ads, 'held', c.aimToggle);
      flag(thumbs.launcher, 'held', me.core.mode === 1);
    }
    this.shown -= dt;
    if (this.shown > 0 || !this.status.root.isConnected) return;
    this.shown = 0.25;
    this.status.update(this.facts(), hud.log);
  }
  private facts(): Facts {
    const { e, me, game: g } = this;
    const { stats, r } = e;
    const n = (v: number): string => Math.round(v).toLocaleString('en-US');
    const car = this.hitCar < 0 ? null : g.vehicles[this.hitCar]!;
    return [
      ['תמונות בשנייה (FPS)', (1000 / this.ms).toFixed(0)], ['זמן לתמונה', `${this.ms.toFixed(1)} ms`], ['רזולוציה', `${Math.round(e.post.width)} x ${Math.round(e.post.height)}`], ['קנה מידה של הרזולוציה', `${Math.round(e.scale * 100)}%`],
      ['קריאות ציור', n(stats.calls)], ['משולשים', n(stats.triangles)], ['עצמים בשטח הפתוח', n(stats.objects)], ['טקסטורות וגאומטריות', `${n(r.info.memory.textures)} / ${n(r.info.memory.geometries)}`],
      ['רמת איכות', ['נמוכה', 'בינונית', 'גבוהה'][e.q.tier]!], ['מעבד גרפי', this.p.gpu], ['מיקום', `${me.core.x.toFixed(1)}, ${me.core.z.toFixed(1)}`], ['לוחמים / רכבים', `${g.fighters.length} / ${g.vehicles.length}`],
      ['engineHits', car ? `${Math.min(car.engineHits, ENGINE_HITS_TO_BURN)} / ${ENGINE_HITS_TO_BURN}, רכב ${car.id + 1}, ${STAGE_NAMES[car.stage]}` : `0 / ${ENGINE_HITS_TO_BURN}`],
    ];
  }

  // ---------------------------------------------------------------- speed of the device
  private measure(real: number): void {
    // A hidden page or a long pause says nothing about the device.
    if (real > 400 || real <= 0) return;
    this.ms = lerp(this.ms, real, 0.06);
    this.adapt(real / 1000);
  }
  /** Lowers the resolution while pictures take too long and raises it again when there is time left. */
  private adapt(sec: number): void {
    const { e, level } = this;
    const lowest = SCALES.findLastIndex((v) => v >= e.q.minScale);
    this.slow = this.ms > 27 ? this.slow + sec : 0;
    this.fast = this.ms < 17.6 ? this.fast + sec : 0;
    if (this.wait > 0) {
      this.wait -= sec;
      // After a while the new size shows whether it helps.
      if (this.wait > 0 || this.ms < this.was * 0.93) return;
      this.bound = true;
      this.rescale(level - 1);
      return;
    }
    if (this.slow > 1.5 && level < lowest && !this.bound) {
      this.failed[level]!++;
      this.was = this.ms;
      this.wait = 1.8;
      this.rescale(level + 1);
    } else if (level > 0 && this.fast > 5 * 2 ** this.failed[level - 1]!) this.rescale(level - 1);
    else if (this.slow > 6 && this.ms > 36 && (level === lowest || this.bound) && e.q.tier > 0 && this.s.quality === 'auto' && !this.told) {
      this.told = true;
      rememberTier(e.q.tier - 1);
      this.hud.say('המכשיר מתקשה באיכות הזאת. בפעם הבאה תיטען איכות נמוכה יותר', 5);
    }
  }
  private rescale(level: number): void {
    this.level = level;
    this.slow = this.fast = 0;
    this.e.scale = SCALES[level]!;
    this.resize();
  }
}
/** Muzzles in the space of the weapon, metres. */
const GUN_MUZZLE: Partial<Record<WeaponId, readonly [number, number, number]>> = { M4: [0, 0, -0.56], M4_LAUNCHER: [0, 0, -0.56], NEGEV: [0, 0, -0.62], MAG: [0, 0, -0.78] };
const AT = new THREE.Vector3();
const NOW = gaze();
