import { moveGrab, moveStretch, startGrab, startStretch } from '../layout.js';

const TAP_MS = 550;
const TAP_DISTANCE = 34;
const START_DISTANCE = 12;
const EDGE = { top: 90, bottom: 140 };
const EDGE_SPEED = 620;
const FOLLOW = 26;

/** מה שאפשר ללחוץ עליו באוויר. הסרת מניה נשארת לעכבר, כי קל לפגוע בה בטעות. */
const TAPPABLE = 'a[href], button:not(:disabled, .handle, .remove .x)';

const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** מעדכן סימון על קבוצת אלמנטים, ומחזיר את מי שנוסף. */
function remark(before, after, className) {
  for (const element of before) if (!after.has(element)) element.classList.remove(className);
  const added = [...after].filter((element) => !before.has(element));
  for (const element of added) element.classList.add(className);
  return added;
}

/**
 * מתרגם ידיים לפעולות על הלוח:
 *   יד פתוחה                  מזיזה את הסמן
 *   סגירת היד או צביטה         תופסת פאנל ומזיזה. באזור ריק: גוללת
 *   סגירה גם של היד השנייה     מגדילה ומקטינה את הפאנל שהראשונה מחזיקה
 *   סגירה קצרה ופתיחה          לחיצה על קישור או כפתור
 *   שחרור על הכדור             מסתיר את הפאנל
 * isPaused מחזיר true כשחלון אישור פתוח: תנועת יד לא יכולה לאשר שום דבר.
 */
export function createHandControl({ board, isPaused, onTap, onEvent = () => {} }) {
  const hands = new Map(); // מזהה → {id, x, y, target, closed, points, stale, press}
  let marked = { panels: new Set(), targets: new Set() };

  const elementAt = ({ x, y }) => document.elementFromPoint(Math.min(x, innerWidth - 1), Math.min(y, innerHeight - 1));
  const targetAt = (element) => element?.closest(TAPPABLE) ?? null;
  const onBoard = (hand) => board.toBoard(hand.x, hand.y);

  function press(hand, time) {
    const held = { start: { x: hand.x, y: hand.y }, time, travel: 0, moving: false, pinched: false, element: null, grip: null, partner: null, helps: null, stretched: false, scrollFrom: null, blocked: isPaused() };
    hand.press = held;
    if (held.blocked) return;
    // יד שנייה שנסגרת בזמן שהראשונה מחזיקה פאנל מצטרפת אליו מכל מקום. שתי ידיים
    // לא נכנסות יחד על פאנל קטן, ולכן אין דרישה שהיא תהיה בדיוק מעליו.
    const owner = [...hands.values()].find((other) => other !== hand && other.press?.grip && !other.press.partner);
    if (owner) {
      held.helps = owner;
      Object.assign(owner.press, { partner: hand, moving: true, stretched: true, stretch: startStretch({ ...owner.press.grip.place }, onBoard(owner), onBoard(hand)) });
      return;
    }
    if (board.overDrop(hand)) return;
    held.element = elementAt(hand);
    const panel = held.element?.closest('.panel');
    held.grip = panel ? board.hold(panel.dataset.panel) : null;
    if (held.grip) held.from = { ...held.grip.place };
    else if (!panel && !targetAt(held.element)) held.scrollFrom = scrollY + hand.y;
  }

  /** אחרי שיד אחת עזבה, השנייה ממשיכה להחזיק מהמקום הנוכחי. */
  function continueAlone(hand) {
    onEvent({ type: 'resized', panel: hand.press.grip.id, by: hand.press.grip.place.scale / hand.press.from.scale });
    Object.assign(hand.press, { partner: null, stretch: null, grab: startGrab({ ...hand.press.grip.place }, onBoard(hand)) });
  }

  function release(hand, time, { lost = false } = {}) {
    const held = hand.press;
    hand.press = null;
    if (!held || held.blocked) return;
    if (held.helps) {
      if (held.helps.press?.partner === hand) continueAlone(held.helps);
      return;
    }
    if (held.partner) {
      // היד שתפסה ראשונה עזבה. הפאנל עובר ליד השנייה.
      held.partner.press = held;
      continueAlone(held.partner);
      return;
    }
    const isTap = !lost && !held.stretched && time - held.time < TAP_MS && held.travel < TAP_DISTANCE;
    if (held.grip) {
      if (isTap || !held.moving) held.grip.cancel();
      else {
        const distance = far(held.from, held.grip.place);
        const type = held.grip.release(lost ? null : hand);
        onEvent({ type, panel: held.grip.id, distance, pinched: held.pinched });
      }
    }
    if (!isTap || isPaused()) return;
    const target = targetAt(held.element);
    if (board.overDrop(held.start)) onTap(null);
    else if (target?.isConnected) onTap(target);
  }

  function highlight() {
    const elements = isPaused() ? [] : [...hands.values()].filter((hand) => !hand.press).map(elementAt);
    const next = {
      panels: new Set(board.free ? elements.map((element) => element?.closest('.panel')).filter(Boolean) : []),
      targets: new Set(elements.map(targetAt).filter(Boolean)),
    };
    for (const panel of remark(marked.panels, next.panels, 'hand-over')) onEvent({ type: 'pointed', panel: panel.dataset.panel });
    remark(marked.targets, next.targets, 'hand-target');
    marked = next;
  }

  function move(hand, seconds) {
    const held = hand.press;
    held.travel = Math.max(held.travel, far(held.start, hand));
    if (held.scrollFrom !== null) {
      const from = scrollY;
      scrollTo({ top: held.scrollFrom - hand.y, behavior: 'instant' });
      if (scrollY !== from) onEvent({ type: 'scrolled', distance: Math.abs(scrollY - from) });
    }
    if (!held.grip) return;
    if (!held.moving) {
      if (held.travel < START_DISTANCE) return;
      held.moving = true;
      held.grab = startGrab({ ...held.grip.place }, onBoard(hand));
    }
    if (!board.overDrop(hand)) {
      const above = Math.max(0, 1 - hand.y / EDGE.top);
      const below = Math.max(0, 1 - (innerHeight - hand.y) / EDGE.bottom);
      if (above || below) scrollBy({ top: (below - above) * EDGE_SPEED * seconds, behavior: 'instant' });
    }
    held.grip.set(held.partner ? moveStretch(held.stretch, onBoard(hand), onBoard(held.partner)) : moveGrab(held.grab, onBoard(hand)), held.partner ? null : hand);
  }

  return {
    /** תוצאה חדשה מהמעקב, כ-30 פעם בשנייה. */
    update(tracked, time) {
      const present = new Set(tracked.map((hand) => hand.id));
      for (const [id, hand] of hands) {
        if (present.has(id)) continue;
        release(hand, time, { lost: true });
        hands.delete(id);
      }
      for (const { id, x, y, closed, pinched, points, stale } of tracked) {
        const hand = hands.get(id) ?? { id, x, y, closed: false, press: null };
        hands.set(id, hand);
        const wasClosed = hand.closed;
        Object.assign(hand, { target: { x, y }, closed, points, stale });
        if (closed && !wasClosed) press(hand, time);
        else if (!closed && wasClosed) release(hand, time);
        if (hand.press && pinched) hand.press.pinched = true;
      }
    },

    /** תנועה חלקה בין תוצאות, בקצב של המסך. מחזיר את הידיים לציור. */
    frame(seconds) {
      const paused = isPaused();
      const follow = 1 - Math.exp(-seconds * FOLLOW);
      for (const hand of hands.values()) {
        hand.x += (hand.target.x - hand.x) * follow;
        hand.y += (hand.target.y - hand.y) * follow;
      }
      for (const hand of hands.values()) {
        const held = hand.press;
        if (!held || held.blocked || held.helps) continue;
        if (paused) {
          held.grip?.cancel();
          held.blocked = true;
          if (held.partner) held.partner.press.blocked = true;
        } else move(hand, seconds);
      }
      highlight();
      return [...hands.values()].map(({ id, x, y, points, closed, stale }) => ({ id, x, y, points, closed, faint: stale || paused }));
    },

    clear(time = performance.now()) {
      for (const hand of hands.values()) release(hand, time, { lost: true });
      hands.clear();
      highlight();
    },
  };
}
