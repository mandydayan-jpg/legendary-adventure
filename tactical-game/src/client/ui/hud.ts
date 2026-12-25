import profilesRaw from '../../../data/profiles.json' with { type: 'json' };
import type { SightId, WeaponId } from '../../shared/arsenal.ts';
import { CHARGE, GRENADES, LAUNCHER_RELOAD, SHELLS, SIGHTS, WEAPONS } from '../../shared/arsenal.ts';
import { BTN, PIN_SEC } from '../../shared/core.ts';
import type { Fighter, Game, UseHint } from '../../shared/game.ts';
import { clamp } from '../../shared/math.ts';
import { EMBLEMS } from '../emblems.generated.ts';
import { flag, h, svg, text } from './dom.ts';
import type { IconName } from './icons.ts';
import { ICON } from './icons.ts';

export interface Profile {
  id: string;
  side: 'BLUE' | 'RED';
  key: string;
  unit: string;
  name: string;
  emblem: string;
  emblemName: string;
  loadKg: number;
  rangeM: number;
  gear: string;
  task: string;
}
export const PROFILES = profilesRaw.profiles as unknown as readonly Profile[];
export const profileOf = (key: string): Profile => PROFILES.find((p) => p.key === key)!;
export const emblem = (p: Profile, cls = 'emblem'): HTMLElement => svg(EMBLEMS[p.emblem]!, cls);
const NADE_ICONS: readonly IconName[] = ['frag', 'smoke', 'stun'];
const SHELL_ICONS: readonly IconName[] = ['he', 'shellSmoke', 'illum'];

/** One line in the short list of events. */
export interface LogLine {
  time: number;
  text: string;
  side: 'BLUE' | 'RED' | '';
}

/** What the picture knows and the rules do not. */
export interface HudView {
  fov: number;
  height: number;
  /** One-sigma spread in radians. */
  spread: number;
  hint: UseHint | null;
  touch: boolean;
  /** Letter on the key for doors, vehicles and charges. */
  use: string;
  /** Something that can be done right here, for example open a door or get into a vehicle. */
  tip: Tip | null;
  /** At the wheel: km/h, gear and whether the handbrake is on. */
  drive: { speed: number; gear: string; hand: boolean } | null;
}
/** Name of the jump key on the prompts. */
export const JUMP_KEY = 'רווח';
/** What the prompt offers: the key and what it does. */
export interface Tip {
  key?: string;
  text: string;
  bad?: boolean;
  /** Below, where it does not cover the marker on the ground. */
  low?: boolean;
}

const COMPASS = [['צפון', 0], ['30', 30], ['60', 60], ['מזרח', 90], ['120', 120], ['150', 150], ['דרום', 180], ['210', 210], ['240', 240], ['מערב', 270], ['300', 300], ['330', 330]] as const;
const DEG = 180 / Math.PI;
/** Pixels per degree on the compass. */
const CP = 3;

export class Hud {
  readonly root: HTMLElement;
  readonly log: LogLine[] = [];
  /** Picture of the stick under the left thumb. */
  private readonly stick = h('div.stick', {}, h('i'));
  private readonly strip = h('div.strip');
  private readonly heading = h('b.num');
  private readonly emblem = h('span.emblem-slot');
  private readonly role = h('b');
  private readonly state = h('span.state');
  private readonly order = h('span.dim');
  private readonly hp = h('i');
  private readonly supp = h('i');
  private readonly posture = h('span.posture');
  private readonly weapon = h('b');
  private readonly sight = h('span.dim');
  private readonly ammo = h('b.big.num');
  private readonly spare = h('span.spare.num');
  private readonly slots = h('div.slots');
  /** On a small screen the instruments behind the wheel are hard to read. */
  private readonly speed = h('b.big.num');
  private readonly gear = h('b.num');
  private readonly drive = h('div.drive', {}, h('div.count', {}, this.speed, h('span.spare', {}, 'קמ"ש')), h('div.names', {}, h('span.dim', {}, 'הילוך'), this.gear));
  private readonly cross = h('div.cross', {}, h('i'), h('i'), h('i'), h('i'), h('s'));
  private readonly mark = h('div.hitmark', {}, h('i'), h('i'), h('i'), h('i'));
  private readonly from = h('div.from');
  private readonly promptKey = h('kbd');
  private readonly promptText = h('span');
  private readonly prompt = h('div.prompt', {}, this.promptKey, this.promptText);
  private readonly ring = h('div.ring');
  /** What fragments have done to the player, with the seconds that are left. */
  private readonly ills = { shock: ill('shock', 'הלם'), slow: ill('slow', 'האטה'), wound: ill('wound', 'פציעה') };
  private readonly note = h('div.note');
  private readonly lines = h('div.log', { 'aria-live': 'off' });
  private readonly dead = h('div.dead', {}, h('b', {}, 'נפגעת'), h('span'));
  private slotKey = '';
  private markT = 0;
  private noteT = 0;
  private hits: { el: HTMLElement; yaw: number; t: number }[] = [];
  private shown = '';
  private postureNow = '';

  constructor(parent: HTMLElement) {
    for (const [name, deg] of COMPASS)
      for (const turn of [-360, 0, 360]) {
        const t = h(name.length > 3 ? 'span.main' : 'span', {}, name);
        t.style.left = `${(deg + turn) * CP}px`;
        this.strip.append(t);
      }
    this.root = h('div.hud', { 'aria-hidden': 'true' },
      h('div.compass', {}, h('div.window', {}, this.strip), this.heading),
      h('div.who', {}, this.emblem, h('div.lines', {}, h('div.row', {}, this.role, this.state), h('div.bar.hp', {}, this.hp), h('div.bar.supp', {}, this.supp), h('div.row', {}, this.posture, this.order))),
      h('div.arm', {}, h('div.row.count', {}, this.ammo, this.spare), h('div.names', {}, this.weapon, this.sight), this.slots),
      this.drive, this.cross, this.mark, this.from, this.ring, h('div.ills', {}, ...Object.values(this.ills).map((q) => q.el)), this.prompt, this.note, this.lines, this.dead, this.stick,
    );
    parent.append(this.root);
  }

  /** Short message in the middle, for example an empty magazine. */
  say(s: string, sec = 1.6): void {
    text(this.note, s);
    this.noteT = sec;
  }
  /** kind: 0 = hit, 1 = head, 2 = down. */
  hit(kind: 0 | 1 | 2): void {
    this.mark.className = `hitmark on k${kind}`;
    this.markT = kind === 2 ? 0.45 : 0.2;
  }
  /** yaw: direction the shot came from. */
  hurtFrom(yaw: number): void {
    const el = h('i');
    this.from.append(el);
    this.hits.push({ el, yaw, t: 1.6 });
    if (this.hits.length > 5) this.hits.shift()!.el.remove();
  }
  event(time: number, s: string, side: LogLine['side'] = ''): void {
    this.log.push({ time, text: s, side });
    if (this.log.length > 120) this.log.shift();
    const el = h(`p.${side || 'NONE'}`, {}, s);
    this.lines.append(el);
    while (this.lines.children.length > 5) this.lines.firstChild!.remove();
    setTimeout(() => el.classList.add('old'), 5200);
    setTimeout(() => el.remove(), 6400);
  }

  private slotsFor(f: Fighter): void {
    const c = f.core;
    const parts: [IconName, number, boolean, string][] = [];
    if (f.kit.launcher) SHELLS.forEach((s, i) => parts.push([SHELL_ICONS[i]!, c.shells[i]! + (c.shell === i ? 1 : 0), c.shellSel === i, s.name]));
    GRENADES.forEach((g, i) => parts.push([NADE_ICONS[i]!, c.nades[i]!, c.nade === i, g.name]));
    if (f.kit.charges) parts.push([c.trigger ? 'remote' : 'charge', c.charges, false, c.trigger ? 'מטען, הפעלה מרחוק' : 'מטען, טיימר']);
    const key = parts.map((p) => `${p[0]}${p[1]}${p[2]}`).join();
    if (key === this.slotKey) return;
    this.slotKey = key;
    this.slots.replaceChildren(...parts.map(([icon, n, on, name]) => {
      const e = h('span.slot', { title: name }, svg(ICON[icon]), h('b.num', {}, String(n)));
      flag(e, 'on', on);
      flag(e, 'none', n === 0);
      return e;
    }));
  }

  /** Once per picture, cheap: only changes what is different. */
  update(dt: number, g: Game, f: Fighter, v: HudView, yaw: number): void {
    const c = f.core;
    const w = WEAPONS[f.kit.weapon];
    const s = SIGHTS[f.kit.sight];
    const p = profileOf(f.role ?? f.kit.weapon);
    if (this.shown !== p.id) {
      this.shown = p.id;
      this.emblem.replaceChildren(emblem(p));
      text(this.role, p.name);
    }
    text(this.state, !f.alive ? 'פגוע' : f.stun > 0.3 ? 'מסונוור' : f.shock > 0.3 ? 'בהלם' : f.supp > 45 ? 'מדוכא' : f.hp < 60 ? 'פצוע' : 'כשיר');
    flag(this.state, 'bad', !f.alive || f.supp > 45 || f.hp < 60 || f.stun > 0.3 || f.shock > 0.3);
    for (const k of ['shock', 'slow', 'wound'] as const) {
      const q = this.ills[k];
      const left = f.alive ? f[k] : 0;
      if (left > q.max || left <= 0) q.max = left;
      flag(q.el, 'on', left > 0);
      if (left <= 0) continue;
      text(q.sec, left.toFixed(1));
      q.el.style.setProperty('--k', (left / q.max).toFixed(3));
    }
    text(this.order, orderOf(f));
    this.hp.style.transform = `scaleX(${f.hp / 100})`;
    this.supp.style.transform = `scaleX(${f.supp / 100})`;
    const posture = f.ride ? 'wheel' : c.crouch ? 'crouch' : c.sprint ? 'sprint' : 'stand';
    if (posture !== this.postureNow) {
      this.postureNow = posture;
      this.posture.replaceChildren(svg(ICON[posture]));
    }
    // Weapon in use.
    if (c.mode) {
      text(this.weapon, 'מטול 40 מ"מ');
      text(this.sight, c.shell >= 0 ? `טעון: ${SHELLS[c.shell]!.name}` : `נטען: ${SHELLS[c.shellSel]!.name}`);
      text(this.ammo, c.shell >= 0 ? '1' : '0');
      text(this.spare, String(c.shells[c.shellSel]));
    } else {
      text(this.weapon, w.name);
      text(this.sight, s.id === 'BUILT_IN' ? 'כוונות ברזל' : s.name);
      text(this.ammo, String(c.ammo));
      text(this.spare, String(c.reserve));
    }
    if (v.drive) {
      text(this.speed, v.drive.speed.toFixed(0));
      text(this.gear, v.drive.hand && v.drive.gear !== 'P' ? `${v.drive.gear}, בלם יד` : v.drive.gear);
    }
    flag(this.drive, 'on', v.drive !== null);
    flag(this.ammo, 'low', !c.mode && c.ammo <= w.rounds * 0.2);
    this.slotsFor(f);

    // Compass: west is on the left.
    const deg = ((-yaw * DEG) % 360 + 360) % 360;
    this.strip.style.transform = `translateX(${-deg * CP}px)`;
    text(this.heading, `${String(Math.round(deg) % 360).padStart(3, '0')}`);

    // Lines round the middle open as far as shots scatter.
    const open = clamp((Math.tan(v.spread * 1.6) / Math.tan(v.fov / DEG / 2)) * (v.height / 2), 3, 90);
    this.cross.style.setProperty('--gap', `${open.toFixed(1)}px`);
    this.cross.style.opacity = String(f.alive && !c.sprint && c.throwT <= 0 ? clamp(1 - c.ads * 2.6, 0, 1) : 0);

    this.markT -= dt;
    if (this.markT <= 0) this.mark.classList.remove('on');
    this.noteT -= dt;
    flag(this.note, 'on', this.noteT > 0);
    for (const q of [...this.hits]) {
      q.t -= dt;
      q.el.style.transform = `rotate(${((yaw - q.yaw) * DEG).toFixed(1)}deg)`;
      q.el.style.opacity = String(clamp(q.t, 0, 1));
      if (q.t <= 0) {
        q.el.remove();
        this.hits.splice(this.hits.indexOf(q), 1);
      }
    }

    // Progress of whatever the hands are doing.
    const total = c.mode ? LAUNCHER_RELOAD : w.reload * (c.ammo === 0 ? 1.12 : 1);
    const work = c.placeT > 0 ? c.placeT / CHARGE.placeSec : c.reloadT > 0 ? 1 - c.reloadT / total : c.throwT > 0 ? Math.min(1, c.throwT / PIN_SEC) : 0;
    this.ring.style.setProperty('--k', String(clamp(work, 0, 1)));
    flag(this.ring, 'on', work > 0 && work < 1);
    this.promptFor(g, f, v);
    flag(this.dead, 'on', !f.alive);
    if (!f.alive) text(this.dead.lastChild as HTMLElement, `חזרה לנקודת הפתיחה בעוד ${Math.max(0, Math.ceil(4 - f.since))}`);
  }

  private promptFor(g: Game, f: Fighter, v: HudView): void {
    const t = this.offer(g, f, v);
    if (t) {
      text(this.promptText, t.text);
      if (t.key && !v.touch) text(this.promptKey, t.key);
    }
    // Without a keyboard the prompt itself is the button.
    const press = v.touch && t?.key ? (t.key === v.use ? String(BTN.USE) : t.key === JUMP_KEY ? String(BTN.JUMP) : '') : '';
    if ((this.prompt.dataset.b ?? '') !== press) {
      if (press) this.prompt.dataset.b = press;
      else delete this.prompt.dataset.b;
    }
    flag(this.promptKey, 'gone', !t?.key || v.touch);
    flag(this.prompt, 'on', t !== null);
    if (t) flag(this.prompt, 'low', t.low === true);
    flag(this.prompt, 'bad', t?.bad === true);
  }
  /** The one thing that matters most here. */
  private offer(g: Game, f: Fighter, v: HudView): Tip | null {
    const mine = g.placed.filter((p) => p.by === f.id);
    const soon = mine.filter((p) => p.t >= 0).sort((a, b) => a.t - b.t)[0];
    if (soon) return { text: `מטען חי: ${soon.t.toFixed(1)} שניות, להתרחק`, bad: true };
    if (f.core.throwT > 0) return v.tip ?? { text: 'שחרור הכפתור זורק את הרימון', low: true };
    const q = v.hint;
    if (q) {
      const what = q.breach.kind === 'DOOR' ? 'דלת נעולה' : 'קיר בלוקים חלש';
      if (q.why === 'ROLE') return { text: `${what}: דרוש חבלן עם מטען פריצה`, bad: true };
      if (q.why === 'EMPTY') return { text: `${what}: לא נשארו מטענים`, bad: true };
      if (q.can) return { key: v.use, text: `הצמדת מטען: ${what} (${f.core.trigger ? 'הפעלה מרחוק' : 'טיימר'})` };
    }
    if (mine.some((p) => p.t < 0)) return { key: 'Q', text: 'הפעלת המטען מרחוק' };
    return v.tip;
  }

  showStick(s: { ox: number; oy: number; x: number; y: number } | null): void {
    flag(this.stick, 'on', s !== null);
    if (!s) return;
    this.stick.style.transform = `translate(${s.ox}px, ${s.oy}px)`;
    const l = Math.hypot(s.x - s.ox, s.y - s.oy);
    const k = l > 58 ? 58 / l : 1;
    (this.stick.firstChild as HTMLElement).style.transform = `translate(${(s.x - s.ox) * k}px, ${(s.y - s.oy) * k}px)`;
  }
}

/** One effect on the body: what it is, how long it lasts, and a line that runs out. */
function ill(icon: IconName, name: string): { el: HTMLElement; sec: HTMLElement; max: number } {
  const sec = h('b.num');
  return { el: h('div.ill', {}, svg(ICON[icon]), h('span', {}, name), sec, h('i')), sec, max: 0 };
}

/** What someone is busy with, in words. */
export function orderOf(f: Fighter): string {
  const c = f.core;
  if (!f.alive) return 'ממתין לחילוץ';
  if (f.ride) return { enter: 'נכנס לרכב', seat: 'נוהג', exit: 'יוצא מהרכב' }[f.ride.phase];
  if (c.placeT > 0) return 'מצמיד מטען';
  if (c.throwT > 0) return 'מכין רימון';
  if (c.reloadT > 0) return 'טוען';
  if (c.sprint) return 'רץ';
  if (c.ads > 0.5) return c.rest ? 'מכוון, נשק נשען' : 'מכוון';
  return Math.hypot(c.vx, c.vz) > 0.4 ? 'נע' : 'מחפה';
}

/** Big buttons for thumbs. */
export function touchButtons(): Record<'root' | 'launcher' | 'use' | 'detonate' | 'crouch' | 'ads' | 'nade' | 'jump', HTMLElement> {
  const b = (cls: string, icon: IconName, label: string, a: Record<string, string | number | boolean>): HTMLElement => h(`button.tb.${cls}`, { type: 'button', 'aria-label': label, tabindex: -1, ...a }, svg(ICON[icon]));
  const launcher = b('t-mode', 'mode', 'מעבר למטול', { 'data-b': BTN.MODE });
  // One button for whatever the hands can do here, the drawing says what it is.
  const use = b('t-use', 'charge', 'פעולה: דלת, רכב או מטען', { 'data-b': BTN.USE });
  use.append(svg(ICON.leaf), svg(ICON.door));
  const detonate = b('t-det', 'remote', 'הפעלת מטען', { 'data-act': 'detonate' });
  const crouch = b('t-crouch', 'crouch', 'כריעה', { 'data-act': 'crouch' });
  const ads = b('t-ads', 'ads', 'כוונת', { 'data-act': 'ads', 'data-turn': true });
  const nade = b('t-nade', 'frag', 'זריקת רימון', { 'data-b': BTN.THROW, 'data-turn': true });
  const jump = b('t-jump', 'jump', 'קפיצה או טיפוס', { 'data-b': BTN.JUMP });
  const root = h('div.touch', {},
    b('t-fire', 'fire', 'ירי', { 'data-b': BTN.FIRE, 'data-turn': true }), b('t-fire2', 'fire', 'ירי', { 'data-b': BTN.FIRE, 'data-turn': true }), ads,
    b('t-reload', 'reload', 'טעינה', { 'data-b': BTN.RELOAD }), crouch, jump, nade, b('t-next', 'smoke', 'החלפת רימון', { 'data-act': 'nade' }), launcher, use, detonate,
  );
  return { root, launcher, use, detonate, crouch, ads, nade, jump };
}

/**
 * What a driver needs: turns under the left thumb, pedals, handbrake and the way out under the right one. The mouse can press them too while it is free.
 * On a keyboard the same drawings name the keys, and they light up with them.
 */
export type Helm = Record<'root' | 'left' | 'right' | 'gas' | 'brake' | 'hand' | 'out' | 'brakeName' | 'outName' | 'outKey', HTMLElement>;
export function helm(): Helm {
  const b = (cls: string, icon: IconName, label: string, key: string, name: HTMLElement | null, a: Record<string, string | number> = {}): HTMLElement =>
    h(`button.${cls}`, { type: 'button', 'aria-label': label, tabindex: -1, ...a }, svg(ICON[icon]), name, h('kbd', {}, key));
  const brakeName = h('span', {}, 'ברקס');
  const outName = h('span', {}, 'יציאה');
  const left = b('turn', 'left', 'פנייה שמאלה', 'A', null);
  const right = b('turn', 'right', 'פנייה ימינה', 'D', null);
  const gas = b('gas', 'gas', 'גז', 'W', h('span', {}, 'גז'), { 'data-drive': 'gas' });
  const brake = b('brake', 'brake', 'ברקס, ובעמידה נסיעה אחורה', 'S', brakeName, { 'data-drive': 'brake' });
  const hand = b('small.hand', 'handbrake', 'בלם יד', JUMP_KEY, h('span', {}, 'בלם יד'), { 'data-b': BTN.JUMP });
  const out = b('small.out', 'door', 'יציאה מהרכב', 'E', outName, { 'data-b': BTN.USE });
  const root = h('div.helm', {}, h('div.turns', { 'data-drive': 'steer' }, left, right), h('div.pedals', {}, hand, out, brake, gas));
  return { root, left, right, gas, brake, hand, out, brakeName, outName, outKey: out.lastChild as HTMLElement };
}

export const SIGHT_TEXT: Readonly<Record<SightId, string>> = {
  M5: 'נקודה אדומה 2 MOA בחלון רחב ומלבני', MEPRO_MOR: 'נקודה 4.3 MOA בחלון פתוח עם כתפיים מעוגלות', IRON: 'חור אחורי מטושטש וכוונת קדמית בין כנפיים',
  ROMEO: 'טבעת 65 MOA ונקודה 2 MOA בצינור קצר', AIMPOINT: 'נקודה 2 MOA בצינור ארוך', EOTECH: 'טבעת 68 MOA עם ארבעה סימנים ונקודה 1 MOA',
  TRIJICON: 'הגדלה 4x, חץ אדום וקווי טווח עד 600 מטר', BUILT_IN: 'כוונות הברזל של המקלע',
};
export const weaponFacts = (id: WeaponId): string => {
  const w = WEAPONS[id];
  return `${w.caliber}, ${w.rounds} כדורים, ${w.rpm} לדקה, ${w.weightKg} ק"ג`;
};
