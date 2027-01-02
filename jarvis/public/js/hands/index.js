import { openCamera } from './camera.js';
import { createHandControl } from './control.js';
import { drawAnchor, drawHand, freshCanvas } from './draw.js';
import { anchor, palmSize } from './pose.js';
import { HandTracker } from './tracker.js';

const HAND_SIZE = 52;

/** היד מצוירת בגודל קבוע סביב הסמן, ולכן רואים מה המערכת רואה בלי שהיא תסתיר את הלוח. */
function handAt({ x, y, points }, aspect) {
  const center = anchor(points);
  const scale = HAND_SIZE / palmSize(points, aspect);
  return points.map((point) => ({ x: x - (point.x - center.x) * aspect * scale, y: y + (point.y - center.y) * scale }));
}

/** שליטה בידיים: מצלמה, מעקב, פעולות על הלוח וציור הידיים על המסך. */
export function createHands({ board, canvas, isPaused, onTap, onEvent, onState }) {
  const tracker = new HandTracker(() => ({ width: innerWidth, height: innerHeight }));
  const control = createHandControl({ board, isPaused, onTap, onEvent });
  let camera = null;
  let state = 'off'; // off, starting, on
  let attempt = 0;
  let tracked = [];
  let aspect = 4 / 3;
  let last = 0;

  function setState(next, message = '', details = {}) {
    state = next;
    onState(next, message, details);
  }

  function onHands({ hands, time, aspect: ratio }) {
    aspect = ratio;
    tracked = tracker.update(hands, { time, aspect });
    control.update(tracked, time);
  }

  function frame(now) {
    if (state !== 'on') return;
    requestAnimationFrame(frame);
    const shown = control.frame(Math.min((now - last) / 1000, 0.1));
    last = now;
    const context = freshCanvas(canvas);
    for (const hand of shown) {
      drawHand(context, handAt(hand, aspect), hand);
      drawAnchor(context, hand, hand);
    }
  }

  function stop(message) {
    attempt += 1;
    camera?.close();
    camera = null;
    control.clear();
    tracker.reset();
    tracked = [];
    freshCanvas(canvas);
    if (state !== 'off') setState('off', message);
  }

  return {
    /** @returns true כשהמצלמה פועלת. */
    async start() {
      if (state !== 'off') return state === 'on';
      attempt += 1;
      const mine = attempt;
      setState('starting');
      try {
        const opened = await openCamera({ onHands, onStop: stop });
        if (mine !== attempt) {
          opened.close(); // כיבו בזמן שהמצלמה נפתחה
          return false;
        }
        camera = opened;
      } catch (error) {
        if (mine === attempt) setState('off', error.message, { blocked: error.blocked });
        return false;
      }
      setState('on');
      last = performance.now();
      requestAnimationFrame(frame);
      return true;
    },
    stop: () => stop(),
    get state() {
      return state;
    },
    /** מה שההדרכה צריכה: התמונה מהמצלמה, ומה המערכת רואה בה עכשיו. */
    get view() {
      return { stream: camera?.stream ?? null, hands: tracked, count: tracked.filter((hand) => !hand.stale).length };
    },
  };
}
