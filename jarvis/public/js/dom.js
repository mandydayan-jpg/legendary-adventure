/** בונה אלמנט. כל טקסט נכנס כטקסט בלבד, ולכן כותרת מאתר חדשות לא יכולה להפוך לקוד. */
export function h(tag, props, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') element.className = value;
    else if (key === 'dataset') Object.assign(element.dataset, value);
    else if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
    else if (key === 'value') element.value = value;
    else element.setAttribute(key, value === true ? '' : String(value));
  }
  element.append(...children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false));
  return element;
}

const SVG = 'http://www.w3.org/2000/svg';
export function svg(tag, attributes, ...children) {
  const element = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes ?? {})) element.setAttribute(key, String(value));
  element.append(...children);
  return element;
}

export const $ = (id) => document.getElementById(id);

/** קישור חיצוני. רק כתובות אינטרנט רגילות הופכות לקישור. */
export function externalLink(url, props, ...children) {
  const safe = /^https?:\/\//i.test(String(url ?? ''));
  return safe ? h('a', { ...props, href: url, target: '_blank', rel: 'noopener noreferrer' }, ...children) : h('span', props, ...children);
}

/** חלון פתוח מסתיר את כל מה שמתחתיו. פתיחה מחדש מעבירה את ההודעות אל מעליו. */
function raise(box) {
  if (!box.showPopover) return;
  if (box.matches(':popover-open')) box.hidePopover();
  box.showPopover();
}

export function toast(message, { bad = false, action = null } = {}) {
  const box = $('toasts');
  const item = h('div', { class: `toast${bad ? ' bad' : ''}` }, h('p', null, message), action && h('button', { class: 'btn', type: 'button', onclick: () => { action.run(); item.remove(); } }, action.label));
  box.append(item);
  while (box.children.length > 3) box.firstElementChild.remove();
  raise(box);
  setTimeout(() => item.remove(), action ? 30_000 : 7_000);
}
