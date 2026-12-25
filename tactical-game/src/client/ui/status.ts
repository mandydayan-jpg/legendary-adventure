import progress from '../../../data/progress.json' with { type: 'json' };
import { h, text } from './dom.ts';
import type { LogLine } from './hud.ts';

interface Item {
  name: string;
  done: boolean;
  missing?: string;
}
export interface Area {
  id: string;
  name: string;
  items: readonly Item[];
}
export const AREAS = progress.areas as readonly Area[];
/** Share of the items of an area that are done, in whole percent. */
export const share = (a: Area): number => Math.floor((a.items.filter((i) => i.done).length / a.items.length) * 100);

const SOURCES: readonly (readonly [string, string, string])[] = [
  ['Three.js', 'MIT', 'https://github.com/mrdoob/three.js'],
  ['Poly Haven', 'CC0', 'https://polyhaven.com/license'],
  ['OpenGameArt: M4A1, AKM, RPG-7, HESCO', 'CC0', 'https://opengameart.org/'],
  ['OpenGameArt: הקלטות של ירי, דלתות, צעדים, מתכת ורכב', 'CC0', 'https://opengameart.org/content/the-free-firearm-sound-library'],
  ['MakeHuman', 'CC0', 'https://github.com/makehumancommunity/makehuman'],
  ['milsymbol', 'MIT', 'https://github.com/spatialillusions/milsymbol'],
  ['IBM Plex Sans Hebrew', 'OFL-1.1', 'https://github.com/IBM/plex'],
];

/** Facts that change while the game runs, label and value. */
export type Facts = readonly (readonly [string, string])[];

/** What is built and what is not, measured values of this device and the last events. */
export class Status {
  readonly root: HTMLElement;
  private readonly facts = h('div.facts-grid');
  private readonly events = h('ul');
  private readonly rows = new Map<string, HTMLElement>();
  private logged: LogLine | undefined;

  constructor() {
    const missing = AREAS.flatMap((a) => a.items.filter((i) => !i.done));
    this.root = h('div.status', {},
      h('h2', {}, 'מה בנוי'),
      ...AREAS.map((a) => {
        const k = share(a);
        const bar = h('i');
        bar.style.transform = `scaleX(${k / 100})`;
        return h('div.area', {}, h('span', {}, a.name), h('b', {}, `${k}%`), h('div.bar', {}, bar));
      }),
      h('h2', {}, 'נמדד עכשיו במכשיר הזה'), this.facts,
      h('h2', {}, 'אירועים אחרונים'), this.events,
      h('h2', {}, 'עוד לא מומש'), h('ul', {}, ...missing.map((i) => h('li', {}, h('b', {}, '[NOT IMPLEMENTED]'), ` ${i.name}: ${i.missing}`))),
      h('h2', {}, 'מקורות ורישוי'), h('ul', {}, ...SOURCES.map(([name, licence, url]) => h('li', {}, h('a', { href: url, target: '_blank', rel: 'noopener' }, name), `, ${licence}`))),
    );
  }

  update(facts: Facts, log: readonly LogLine[]): void {
    for (const [k, v] of facts) {
      let el = this.rows.get(k);
      if (!el) {
        this.rows.set(k, (el = h('span')));
        this.facts.append(h('span', {}, k), el);
      }
      text(el, v);
    }
    const last = log[log.length - 1];
    if (last === this.logged) return;
    this.logged = last;
    this.events.replaceChildren(...log.slice(-8).reverse().map((l) => h('li', {}, `${stamp(l.time)}  ${l.text}`)));
  }
}
const stamp = (s: number): string => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
