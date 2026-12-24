type Child = Node | string | null | undefined | false;
type Attrs = Record<string, string | number | boolean | null | undefined | ((e: Event) => void)>;

/** Small builder for elements: h('button.big', { onclick }, 'text'). */
export function h<T extends HTMLElement = HTMLElement>(spec: string, attrs: Attrs = {}, ...children: Child[]): T {
  const [tag, ...classes] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (classes.length) el.className = classes.join(' ');
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (typeof v === 'function') el.addEventListener(k.replace(/^on/, ''), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c) el.append(c);
  return el as T;
}
/** Drawings that were written in this project or generated from data/profiles.json. */
export function svg(markup: string, cls = ''): HTMLElement {
  const s = document.createElement('span');
  s.className = `svg ${cls}`;
  s.innerHTML = markup;
  return s;
}
/** Sets text only when it changed. */
export function text(el: HTMLElement, s: string): void {
  if (el.textContent !== s) el.textContent = s;
}
export function flag(el: HTMLElement, cls: string, on: boolean): void {
  if (el.classList.contains(cls) !== on) el.classList.toggle(cls, on);
}
/** Row of choices of which one is taken. */
export function choice<T extends string | number>(label: string, options: readonly (readonly [T, string])[], value: T, pick: (v: T) => void): HTMLElement {
  const row = h('div.choice', { role: 'radiogroup', 'aria-label': label });
  for (const [v, name] of options) {
    const b = h('button', { type: 'button', role: 'radio', 'aria-checked': v === value ? 'true' : 'false', onclick: () => {
      for (const o of row.children) o.setAttribute('aria-checked', o === b ? 'true' : 'false');
      pick(v);
    } }, name);
    row.append(b);
  }
  return row;
}
export function slider(label: string, min: number, max: number, step: number, value: number, show: (v: number) => string, change: (v: number) => void): HTMLElement {
  const out = h('output', {}, show(value));
  const i = h<HTMLInputElement>('input', { type: 'range', min, max, step, value, 'aria-label': label, oninput: () => {
    const v = Number(i.value);
    out.textContent = show(v);
    change(v);
  } });
  return h('label.slider', {}, h('span', {}, label), out, i);
}
