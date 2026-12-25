import type { SightId } from '../../shared/arsenal.ts';
import { RED_WEAPONS, ROLE, ROLES, SIGHTS, WEAPONS } from '../../shared/arsenal.ts';
import { OUTFITS } from '../../shared/outfits.ts';
import type { Settings } from '../settings.ts';
import { choice, h, slider, svg, text } from './dom.ts';
import { emblem, profileOf, SIGHT_TEXT, weaponFacts } from './hud.ts';
import { ICON } from './icons.ts';

export type Place = 'range' | 'south' | 'square' | 'alley' | 'dunes';
export const PLACES: readonly (readonly [Place, string, string])[] = [
  ['range', 'מטווח', 'מטרות ב-25, 50, 100, 200 ו-300 מטר'], ['south', 'כניסה דרומית', 'הדרך אל הכפר, מול הבתים הראשונים'], ['square', 'כיכר הכפר', 'צומת הרחובות הראשיים'], ['alley', 'סמטה', 'מעבר צר עם חול שנסחף פנימה'], ['dunes', 'דיונות', 'מבט על הכפר מרצועת החול'],
];
export interface MenuActions {
  /** Anything about role, sight, opponents, light or controls has changed. */
  changed: () => void;
  go: (p: Place) => void;
  enter: () => void;
  aim: (on: boolean) => void;
  /** Everything in the village back to how it was at the beginning. */
  reset: () => void;
  quality: () => void;
  /** Plays one sound as loud as it would be now. */
  hear: () => void;
}
type Tab = 'who' | 'foe' | 'area' | 'set' | 'state';
const TABS: readonly (readonly [Tab, string])[] = [['who', 'לוחם'], ['foe', 'אויב'], ['area', 'שטח'], ['set', 'הגדרות'], ['state', 'סטטוס']];
const keysFor = (use: string): readonly (readonly [string, string])[] => [
  ['W A S D', 'תנועה. ברכב: גז, ברקס והגה, ורווח הוא בלם יד'], ['עכבר', 'מבט, ירי בלחיצה שמאלית, כוונת בימנית'], ['Shift', 'ריצה'], ['C', 'כריעה'], ['רווח', 'קפיצה, וליד קיר נמוך טיפוס מעליו. בכריעה הטיפוס שקט'], ['R', 'טעינה'], ['G', 'רימון: להחזיק ולשחרר'], ['H', 'סוג רימון'],
  ['X', 'רובה או מטול'], ['B', 'תחמושת מטול'], [use, 'דלת, כניסה לרכב ויציאה, הצמדת מטען פריצה'], ['Z', 'טיימר או הפעלה מרחוק'], ['Q', 'הפעלת מטען מרחוק'], ['T / גלגלת', 'הכוונת הבאה'], ['1 - 6', 'פק"ל'], ['N', 'יום או לילה'], ['V', 'מבט מגוף שלישי [NOT IMPLEMENTED]'], ['P', 'סטטוס והתקדמות'], ['M / Tab', 'תפריט'],
];
export const hourText = (v: number): string => `${String(Math.floor(v) % 24).padStart(2, '0')}:${String(Math.round((v % 1) * 60)).padStart(2, '0')}`;

/** Panel at the side: the world and the weapon stay in view and follow every choice. */
export class Menu {
  readonly root: HTMLElement;
  open = false;
  private tab: Tab = 'who';
  private readonly body = h('div.body');
  private readonly tabs = h('div.tabs', { role: 'tablist' });
  private readonly enter: HTMLElement;
  private readonly s: Settings;
  private readonly on: MenuActions;
  private readonly state: HTMLElement;
  private aiming = false;

  constructor(parent: HTMLElement, s: Settings, on: MenuActions, state: HTMLElement) {
    this.s = s;
    this.on = on;
    this.state = state;
    for (const [id, name] of TABS) this.tabs.append(h('button', { type: 'button', role: 'tab', 'data-tab': id, onclick: () => this.show(id) }, name));
    this.enter = h('button.primary', { type: 'button', onclick: () => on.enter() }, 'כניסה לשטח');
    this.root = h('section.menu', { 'aria-label': 'תפריט' },
      h('header', {}, h('div.brand', {}, h('b', {}, 'קו מגע'), h('i')), h('span', {}, 'שלב הבסיס: כפר, לוחם, אויב, נשקים וכוונות')), this.tabs, this.body, h('footer', {}, this.enter, h('p', {}, 'משחק בדיוני. אינו קשור לצה"ל או לגוף כלשהו, והסמלים גנריים.')),
    );
    parent.append(this.root);
    this.show('who');
  }

  toggle(on: boolean, running: boolean): void {
    this.open = on;
    this.root.classList.toggle('on', on);
    text(this.enter, running ? 'חזרה לשטח' : 'כניסה לשטח');
    if (on) this.show(this.tab);
    else this.aim(false);
  }
  private aim(on: boolean): void {
    this.aiming = on;
    this.on.aim(on);
  }

  show(tab: Tab): void {
    this.tab = tab;
    for (const b of this.tabs.children) b.setAttribute('aria-selected', String((b as HTMLElement).dataset.tab === tab));
    const make = { who: () => this.who(), foe: () => this.foe(), area: () => this.area(), set: () => this.settings(), state: () => [this.state] }[tab];
    this.body.replaceChildren(...make());
    this.body.scrollTop = 0;
    if (this.open && tab !== 'who') this.aim(false);
  }

  private card(key: string): HTMLElement {
    const p = profileOf(key);
    const row = (a: string, b: string): HTMLElement => h('div', {}, h('dt', {}, a), h('dd', {}, b));
    return h(`article.card.${p.side}`, {}, h('div.head', {}, emblem(p), h('div', {}, h('b', {}, p.name), h('span', {}, p.unit))), h('dl', {},
      row('מזהה', p.id), row('סמל', `${p.emblemName}, APP-6 גנרי`), row('משימה', p.task), row('ציוד', p.gear), row('משקל', `${p.loadKg} ק"ג`), row('טווח יעיל', `${p.rangeM} מטר`), row('סטטוס', 'כשיר'), row('פקודה פעילה', p.side === 'BLUE' ? 'כוננות' : 'מארב')),
      h('small', {}, '[UNVERIFIED / GENERIC TACTICAL SVG]'));
  }

  private who(): HTMLElement[] {
    const { s, on } = this;
    const list = h('div.roles', { role: 'radiogroup', 'aria-label': 'פק"ל' });
    for (const r of ROLES) {
      const p = profileOf(r.id);
      list.append(h('button', { type: 'button', role: 'radio', 'aria-checked': String(r.id === s.role), onclick: () => {
        s.role = r.id;
        on.changed();
        this.refresh();
      } }, emblem(p), h('span', {}, h('b', {}, r.name), h('span', {}, WEAPONS[r.weapon].name))));
    }
    const role = ROLE[s.role];
    const sight = s.sights[s.role] ?? role.sights[0]!;
    const own = role.sights.includes(sight) ? sight : role.sights[0]!;
    const out = [h('h2', {}, 'פק"ל ונשק'), list, h('p.facts', {}, weaponFacts(role.weapon)), h('h2', {}, 'כוונת')];
    if (role.sights.length > 1)
      out.push(choice('כוונת', role.sights.map((id) => [id, SIGHTS[id].name.replace(/ \(.*/, '')] as const), own, (id: SightId) => {
        s.sights[s.role] = id;
        on.changed();
        text(this.body.querySelector('.sight-text') as HTMLElement, SIGHT_TEXT[id]);
      }));
    else out.push(h('p.only', {}, SIGHTS[own].name));
    out.push(h('p.sight-text', {}, SIGHT_TEXT[own]), choice('מבט', [[0, 'מהמותן'], [1, 'דרך הכוונת']] as const, this.aiming ? 1 : 0, (v) => this.aim(v === 1)), this.card(s.role));
    return out;
  }

  /** Weapons and clothes are defined, the figures are not made yet: so there is nothing to choose here. */
  private foe(): HTMLElement[] {
    return [
      h('p.todo', {}, h('b', {}, '[NOT IMPLEMENTED]'), ' דמות האויב עוד לא נבנתה, ולכן אין כרגע אויבים בשטח. מספר, נשק ולבוש ייפתחו לבחירה כשהדמות תהיה מוכנה.'),
      h('h2', {}, 'ארבעת הנשקים של הצד האדום'), ...RED_WEAPONS.map((w) => this.card(w)),
      h('h2', {}, 'פרופילי לבוש'), h('ul.plain', {}, ...OUTFITS.map((o) => h('li', {}, o.name))), h('p.sight-text', {}, 'ללא דגלים, סמלים או כיתוב של ארגון אמיתי.'),
    ];
  }

  private area(): HTMLElement[] {
    const { s, on } = this;
    return [
      h('h2', {}, 'נקודת התחלה'), h('div.places', {}, ...PLACES.map(([id, name, about]) => h('button', { type: 'button', onclick: () => on.go(id) }, h('b', {}, name), h('span', {}, about)))),
      h('h2', {}, 'שעה ומזג אוויר'), slider('שעה', 0, 23.75, 0.25, s.hour, hourText, (v) => ((s.hour = v), on.changed())),
      choice('שעות', [[6.75, 'זריחה'], [12, 'צהריים'], [15.5, 'אחר הצהריים'], [22, 'לילה']] as const, s.hour, (v) => ((s.hour = v), on.changed(), this.refresh())),
      choice('מזג אוויר', [['CLEAR', 'בהיר'], ['DUST', 'אובך'], ['RAIN', 'גשם']] as const, s.weather, (v) => ((s.weather = v), on.changed())),
      h('h2', {}, 'מצב הכפר'), h('button.wide', { type: 'button', onclick: () => on.reset() }, 'איפוס הכפר'), h('p.sight-text', {}, 'סוגר את כל הדלתות, ומחזיר דלתות וקירות שנפרצו, זכוכיות, רכבים ומטרות למצב ההתחלה.'),
      h('p.sight-text', {}, 'מפה של 1,000 על 1,000 מטר, יחידה אחת היא מטר אחד. ליבת הכפר 250 על 250 מטר.'),
    ];
  }

  private settings(): HTMLElement[] {
    const { s, on } = this;
    return [
      h('h2', {}, 'תצוגה'), choice('איכות', [['auto', 'אוטומטי'], ['0', 'נמוכה'], ['1', 'בינונית'], ['2', 'גבוהה']] as const, s.quality, (v) => ((s.quality = v), on.changed(), on.quality())),
      h('p.sight-text', {}, 'שינוי איכות טוען את המשחק מחדש.'),
      slider('שדה ראייה', 45, 75, 1, s.fov, (v) => `${v} מעלות`, (v) => ((s.fov = v), on.changed())), choice('תנודת מצלמה', [[1, 'עם תנודת הליכה'], [0, 'בלי']] as const, s.sway ? 1 : 0, (v) => ((s.sway = v === 1), on.changed())),
      h('h2', {}, 'שליטה'), slider('רגישות מבט', 0.2, 3, 0.05, s.sensitivity, (v) => v.toFixed(2), (v) => ((s.sensitivity = v), on.changed())),
      h('p.facts', {}, 'מקש פעולה: דלתות, רכבים ומטעני פריצה'), choice('מקש פעולה', [['E', 'E'], ['F', 'F']] as const, s.useKey, (v) => ((s.useKey = v), on.changed(), this.refresh())),
      h('h2', {}, 'שמע'), slider('עוצמת קול', 0, 1, 0.05, s.volume, (v) => `${Math.round(v * 100)}%`, (v) => ((s.volume = v), on.changed())), h('button.wide', { type: 'button', onclick: () => on.hear() }, 'השמעת ירייה לדוגמה'),
      h('p.sight-text', {}, 'הכיוון, המרחק וההדהוד מחושבים לפי המקום בכפר. באוזניות שומעים מאיפה הקול מגיע.'),
      h('button.wide', { type: 'button', onclick: () => fullscreen() }, svg(ICON.full), 'מסך מלא'),
      h('h2', {}, 'מקשים במחשב'), h('dl.keys', {}, ...keysFor(s.useKey).map(([k, t]) => h('div', {}, h('dt', {}, k), h('dd', {}, t)))),
      h('h2', {}, 'בטלפון'), h('p.sight-text', {}, 'אגודל שמאל זז, אגודל ימין מביט. דחיפה מלאה קדימה היא ריצה. גרירה על כפתור הירי מכוונת בזמן ירי.'),
    ];
  }

  private refresh(): void {
    const y = this.body.scrollTop;
    const t = this.tab;
    const make = { who: () => this.who(), foe: () => this.foe(), area: () => this.area(), set: () => this.settings(), state: () => [this.state] }[t];
    this.body.replaceChildren(...make());
    this.body.scrollTop = y;
  }
}

/** Not every phone browser and embedded page allows it, then nothing happens. wide: also turns the picture sideways, where that is possible. */
export function fullscreen(wide = true): void {
  if (document.fullscreenElement) {
    void document.exitFullscreen();
    return;
  }
  const el = document.documentElement;
  void el.requestFullscreen?.({ navigationUI: 'hide' }).then(() => (wide ? (screen.orientation as unknown as { lock?: (o: string) => Promise<void> }).lock?.('landscape') : undefined)).catch(() => undefined);
}
