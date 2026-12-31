import { h } from './dom.js';
import { MAX_SCALE, MIN_SCALE, arrange, clamp, columnsFor, keepReachable, moveGrab, startGrab } from './layout.js';

const STORAGE = 'jarvis-layout';
const GAP = 22;
const KEY_STEP = 24;

function readSaved() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE)) ?? {};
    const valid = ([, place]) => place && (place.hidden === true || [place.x, place.y, place.scale].every(Number.isFinite));
    return new Map(Object.entries(saved).filter(valid));
  } catch {
    return new Map();
  }
}

/**
 * הלוח: כל פאנל הוא חפץ עצמאי שאפשר לתפוס, להזיז, להגדיל ולהסתיר.
 * פאנל שלא הוזז מסודר אוטומטית. פאנל שהוזז נשאר בדיוק איפה ששמו אותו.
 * @param dropZone האלמנט העגול ששחרור עליו מסתיר פאנל
 */
export function createBoard(root, { dropZone, onChange = () => {} }) {
  const panels = new Map(); // מזהה → {element, handle, body, foot, span, place, width}
  const saved = readSaved(); // מזהה → {x כחלק מרוחב הלוח, y, scale} או {hidden: true}
  const held = new Set();
  let top = 1;
  let columns = 0;
  let queued = 0;
  let focused = { panel: null, story: null };

  const isFree = () => columns > 1;

  function save() {
    localStorage.setItem(STORAGE, JSON.stringify(Object.fromEntries(saved)));
    onChange();
  }

  function put(panel, { x, y, scale }) {
    panel.place = { x, y, scale };
    panel.element.style.translate = `${x.toFixed(1)}px ${y.toFixed(1)}px`;
    panel.element.style.scale = scale;
  }

  /** מחשב מחדש את המקום של כל פאנל שלא מוחזק כרגע ביד. */
  function layout() {
    queued = 0;
    const width = root.clientWidth;
    if (!width || !panels.size) return;
    columns = columnsFor(width);
    root.dataset.free = isFree();
    const shown = [...panels.values()].filter((panel) => !saved.get(panel.id)?.hidden);
    const columnWidth = (width - GAP * (columns - 1)) / columns;
    for (const panel of shown) {
      const span = Math.min(panel.span, columns);
      panel.width = columnWidth * span + GAP * (span - 1);
      panel.element.style.width = `${panel.width}px`;
    }
    const heights = new Map(shown.map((panel) => [panel.id, panel.element.offsetHeight]));
    const { places, height } = arrange(shown.map(({ id, span }) => ({ id, span, height: heights.get(id) })), { width, gap: GAP });
    let bottom = height;
    for (const panel of shown) {
      const custom = isFree() ? saved.get(panel.id) : null;
      panel.element.classList.toggle('moved', Boolean(custom));
      if (!held.has(panel.id)) {
        const auto = { ...places.get(panel.id), scale: 1 };
        put(panel, custom ? keepReachable({ x: custom.x * width, y: custom.y, scale: custom.scale }, { width: panel.width, boardWidth: width }) : auto);
      }
      bottom = Math.max(bottom, panel.place.y + heights.get(panel.id) * panel.place.scale);
    }
    root.style.height = `${bottom}px`;
    root.classList.add('ready');
  }

  function schedule() {
    queued ||= requestAnimationFrame(layout);
  }

  const observer = new ResizeObserver(schedule);
  observer.observe(root);
  document.fonts?.ready.then(schedule);

  function applyFocus() {
    root.classList.toggle('focusing', panels.has(focused.panel) && !saved.get(focused.panel)?.hidden);
    for (const [id, { element }] of panels) {
      element.classList.toggle('is-focus', id === focused.panel);
      for (const story of element.querySelectorAll('[data-story]')) story.classList.toggle('is-focus', id === focused.panel && story.dataset.story === focused.story);
    }
  }

  function raise(panel) {
    top += 1;
    panel.element.style.zIndex = top;
  }

  function create(id, { span = 1, className = '' }) {
    const handle = h('button', { class: 'handle', type: 'button', 'aria-describedby': 'move-help' });
    const panel = { id, span, handle, body: h('div', { class: 'frame' }), foot: h('div', { class: 'foot' }), place: { x: 0, y: 0, scale: 1 }, width: 0 };
    panel.element = h('section', { class: `panel ${className}`, dataset: { panel: id } }, h('h2', { class: 'tab' }, handle), panel.body, panel.foot, h('div', { class: 'grip', 'aria-hidden': 'true', title: 'גרירה לשינוי גודל' }));
    panel.element.hidden = Boolean(saved.get(id)?.hidden);
    panels.set(id, panel);
    root.append(panel.element);
    observer.observe(panel.element);
    return panel;
  }

  // ---------- תפיסה ----------

  /** האם הנקודה (בפיקסלים של החלון) נמצאת על הכדור. */
  function overDrop({ x, y }) {
    const { left, top: above, width } = dropZone.getBoundingClientRect();
    return Math.hypot(x - left - width / 2, y - above - width / 2) < width / 2;
  }

  /**
   * מחזיק פאנל עד לשחרור. המקום החדש נשמר כשמשחררים.
   * at הוא מקום היד או העכבר בחלון. שחרור מעל הכדור מסתיר את הפאנל.
   */
  function hold(id) {
    const panel = panels.get(id);
    if (!panel || !isFree() || held.has(id) || panel.element.hidden) return null;
    held.add(id);
    raise(panel);
    panel.element.classList.add('held');
    const letGo = () => {
      held.delete(id);
      panel.element.classList.remove('held');
      dropZone.classList.remove('drop');
    };
    return {
      id,
      width: panel.width,
      get place() {
        return panel.place;
      },
      set({ x, y, scale }, at = null) {
        put(panel, { x, y, scale: clamp(scale, MIN_SCALE, MAX_SCALE) });
        dropZone.classList.toggle('drop', at !== null && overDrop(at));
      },
      /** @returns 'hidden' או 'moved' */
      release(at = null) {
        letGo();
        if (at && overDrop(at)) {
          hide(id);
          return 'hidden';
        }
        const width = root.clientWidth;
        const place = keepReachable(panel.place, { width: panel.width, boardWidth: width });
        saved.set(id, { x: place.x / width, y: place.y, scale: place.scale });
        layout();
        save();
        return 'moved';
      },
      cancel() {
        letGo();
        layout();
      },
    };
  }

  const toBoard = (clientX, clientY) => {
    const box = root.getBoundingClientRect();
    return { x: clientX - box.left, y: clientY - box.top };
  };

  // עכבר ומגע: גוררים מהלשונית או מהשוליים, ומשנים גודל מהפינה.
  root.addEventListener('pointerdown', (event) => {
    const element = event.target.closest('.panel');
    const resizing = event.target.closest('.grip');
    const handles = event.pointerType === 'mouse' ? '.grip, .handle, .foot' : '.grip, .handle';
    if (!element || event.button !== 0 || !event.target.closest(handles)) return;
    const first = { x: event.clientX, y: event.clientY };
    const start = toBoard(first.x, first.y);
    let grip = null;
    let before = null;
    const move = ({ clientX, clientY }) => {
      if (!grip) {
        if (Math.hypot(clientX - first.x, clientY - first.y) < 4) return;
        grip = hold(element.dataset.panel);
        if (!grip) return;
        before = { ...grip.place };
      }
      const point = toBoard(clientX, clientY);
      if (!resizing) {
        grip.set(moveGrab(startGrab(before, start), point), { x: clientX, y: clientY });
        return;
      }
      // הפינה הימנית העליונה נשארת במקום, והשמאלית התחתונה הולכת אחרי העכבר.
      const right = before.x + grip.width * before.scale;
      const scale = clamp((right - point.x) / grip.width, MIN_SCALE, MAX_SCALE);
      grip.set({ x: right - grip.width * scale, y: before.y, scale });
    };
    const stop = ({ type, clientX, clientY }) => {
      root.removeEventListener('pointermove', move);
      root.removeEventListener('pointerup', stop);
      root.removeEventListener('pointercancel', stop);
      if (type === 'pointercancel') grip?.cancel();
      else grip?.release(resizing ? null : { x: clientX, y: clientY });
    };
    root.setPointerCapture(event.pointerId);
    root.addEventListener('pointermove', move);
    root.addEventListener('pointerup', stop);
    root.addEventListener('pointercancel', stop);
  });

  // מקלדת: חצים מזיזים, פלוס ומינוס משנים גודל, Delete מסתיר.
  root.addEventListener('keydown', (event) => {
    if (!event.target.matches('.handle')) return;
    const id = event.target.closest('.panel').dataset.panel;
    const steps = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const sizes = { '+': 0.1, '=': 0.1, '-': -0.1 };
    if (event.key === 'Delete') {
      event.preventDefault();
      hide(id);
      return;
    }
    if (!steps[event.key] && !sizes[event.key]) return;
    const grip = hold(id);
    if (!grip) return;
    event.preventDefault();
    const { x, y, scale } = grip.place;
    if (sizes[event.key]) grip.set({ x, y, scale: scale + sizes[event.key] });
    else grip.set({ x: x + steps[event.key][0] * KEY_STEP, y: y + steps[event.key][1] * KEY_STEP, scale });
    grip.release();
    event.target.scrollIntoView({ block: 'nearest' });
  });

  function hide(id) {
    const panel = panels.get(id);
    if (!panel) return;
    panel.element.hidden = true;
    saved.set(id, { hidden: true });
    layout();
    save();
  }

  return {
    /**
     * מעדכן פאנל, או יוצר אותו בפעם הראשונה. המסגרת עצמה לא מוחלפת, ולכן
     * עדכון חדשות באמצע גרירה לא מפיל את הפאנל מהיד.
     */
    update({ id, title, source = '', stamp = '', span, className, content }) {
      const panel = panels.get(id) ?? create(id, { span, className });
      // קלט שנמצא באמצע הקלדה לא נמחק בזמן רענון.
      if (panel.body.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
      panel.handle.textContent = title;
      panel.element.setAttribute('aria-label', title);
      panel.body.replaceChildren(...[content].flat(Infinity).filter(Boolean));
      panel.foot.hidden = !source && !stamp;
      panel.foot.replaceChildren(h('span', null, source), h('span', null, stamp));
      if (focused.panel === id) applyFocus();
    },
    focus(panel, story = null) {
      focused = { panel, story };
      applyFocus();
      const element = panel && panels.get(panel)?.element;
      if (!element || element.hidden) return;
      raise(panels.get(panel));
      const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
      (element.querySelector('.story.is-focus') ?? element).scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
    },
    hold,
    overDrop,
    toBoard,
    /** מחזיר פאנלים מוסתרים בלי לגעת במה שהוזז. מחזיר את מספרם. */
    unhide() {
      const hidden = [...panels.values()].filter(({ element }) => element.hidden);
      for (const { id, element } of hidden) {
        saved.delete(id);
        element.hidden = false;
      }
      layout();
      save();
      return hidden.length;
    },
    reset() {
      saved.clear();
      for (const { element } of panels.values()) {
        element.hidden = false;
        element.style.zIndex = '';
      }
      layout();
      save();
    },
    get free() {
      return isFree();
    },
    get changed() {
      return saved.size > 0;
    },
  };
}
