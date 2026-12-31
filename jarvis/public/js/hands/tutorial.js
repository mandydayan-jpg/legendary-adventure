import { h } from '../dom.js';
import { drawAnchor, drawHand, freshCanvas } from './draw.js';
import { POSES } from './poses.js';

const SEEN_MS = 1_000;
const MOVE_DISTANCE = 90;
const RESIZE_BY = 0.15;
const SCROLL_DISTANCE = 140;
const NEXT_AFTER_MS = 1_300;
const DEMO_MS = 3_600;

/** כל תנועה ומה היא עושה. הטבלה הזו מוצגת בסוף ההדרכה ובהגדרות. */
export const GESTURES = [
  ['יד פתוחה', 'מזיזה את הסמן. הפאנל שמתחתיו נדלק'],
  ['סגירת כל היד', 'תופסת פאנל. פתיחת היד מניחה אותו'],
  ['צביטה באגודל ואצבע', 'תופסת פאנל, בדיוק כמו סגירת היד'],
  ['סגירת שתי הידיים', 'אחת תופסת פאנל והשנייה מצטרפת: מרחיקים כדי להגדיל, מקרבים כדי להקטין'],
  ['סגירה קצרה ופתיחה מיד', 'לחיצה על קישור או כפתור'],
  ['תפיסת מקום ריק ומשיכה', 'גלילה של המסך'],
  ['שחרור פאנל על הכדור', 'מסתיר אותו. סגירה קצרה על הכדור מחזירה'],
];

const STEPS = [
  { id: 'show', title: 'מרימים יד מול המצלמה', text: 'כל היד צריכה להיות בתמונה, במרחק של חצי מטר עד מטר. על המסך תופיע יד זוהרת שמחקה אותה.' },
  { id: 'point', title: 'מצביעים', text: 'יד פתוחה מזיזה את הסמן. העיגול שלידה הוא הנקודה שתופסת.', goal: (progress) => `פאנלים שנדלקו: ${Math.min(progress, 3)} מתוך 3` },
  { id: 'grab', title: 'תופסים ומזיזים', text: 'סוגרים את היד מעל פאנל כאילו תופסים כדור, מזיזים, ופותחים כדי להניח.' },
  { id: 'pinch', title: 'תופסים בשתי אצבעות', text: 'צובטים פאנל עם האגודל והאצבע, מזיזים ומשחררים.' },
  { id: 'resize', title: 'מגדילים ומקטינים', text: 'תופסים פאנל ביד אחת וסוגרים גם את השנייה. מרחיקים כדי להגדיל, מקרבים כדי להקטין.' },
  { id: 'tap', title: 'לוחצים', text: 'סגירה קצרה ופתיחה מיד היא לחיצה. אפשר לנסות על הכפתור שכאן.' },
  { id: 'scroll', title: 'גוללים', text: 'תופסים מקום ריק, למשל ליד שורת הבקשה שבתחתית המסך, ומושכים למעלה או למטה.' },
  { id: 'hide', title: 'מסתירים', text: 'גוררים פאנל אל הכדור ומשחררים. סגירה קצרה ופתיחה על הכדור מחזירה אותו.' },
];

const mix = (from, to, part) => from.map(([x, y], i) => [x + (to[i][0] - x) * part, y + (to[i][1] - y) * part]);
const ease = (part) => part * part * (3 - 2 * part);
/** ערך שעולה מ-0 ל-1 בין שני רגעים ויורד בחזרה בין שניים אחרים. */
const pulse = (time, up, full, down, end) => ease(Math.max(0, Math.min(1, time < down ? (time - up) / (full - up) : 1 - (time - down) / (end - down))));

/** ההדגמה המצוירת של כל שלב. time בין 0 ל-1 לאורך הלולאה. */
function drawDemo(canvas, id, time) {
  const context = freshCanvas(canvas);
  const { clientWidth: width, clientHeight: height } = canvas;
  const size = height * (id === 'resize' ? 0.25 : 0.34);
  const hand = (x, y, pose, closing, mirror = 1) => {
    const shape = mix(POSES.open, POSES[pose], closing);
    const at = shape.map(([px, py]) => ({ x: x + px * size * mirror, y: y + (py + 1.1) * size }));
    drawHand(context, at, { closed: closing > 0.7 });
    drawAnchor(context, { x, y }, { closed: closing > 0.7 });
  };
  const box = (x, y, scale, held) => {
    const w = width * 0.34 * scale;
    const tall = height * 0.36 * scale;
    context.strokeStyle = held ? '#8fe9f8' : '#2b8fa6';
    context.lineWidth = held ? 2.5 : 1.5;
    context.fillStyle = 'rgba(17, 34, 58, .9)';
    context.beginPath();
    context.roundRect(x - w / 2, y - tall / 2, w, tall, 5);
    context.fill();
    context.stroke();
  };
  const [cx, cy] = [width / 2, height * 0.44];
  const swing = Math.sin(time * Math.PI * 2);

  if (id === 'show' || id === 'point') {
    if (id === 'point') for (const side of [-1, 1]) box(cx + side * width * 0.27, cy, 0.85, swing * side > 0.35);
    hand(cx + swing * width * (id === 'point' ? 0.27 : 0.04), cy, 'fist', 0);
  } else if (id === 'grab' || id === 'pinch') {
    const closing = pulse(time, 0.12, 0.24, 0.72, 0.82);
    const x = cx + width * 0.24 * (1 - 2 * pulse(time, 0.28, 0.66, 0.9, 1));
    box(time > 0.86 ? cx - width * 0.24 : x, cy, 1, closing > 0.7);
    hand(x, cy, id === 'grab' ? 'fist' : 'pinch', closing);
  } else if (id === 'resize') {
    const closing = pulse(time, 0.1, 0.2, 0.86, 0.96);
    const wide = pulse(time, 0.24, 0.5, 0.56, 0.82);
    const reach = width * (0.18 + 0.16 * wide);
    box(cx, cy, 1 + 0.9 * wide, closing > 0.7);
    hand(cx - reach, cy, 'pinch', closing, -1);
    hand(cx + reach, cy, 'pinch', closing);
  } else if (id === 'tap') {
    const closing = pulse((time * 2) % 1, 0.3, 0.42, 0.5, 0.62);
    box(cx, cy, 0.62, closing > 0.7);
    hand(cx, cy, 'pinch', closing);
  } else if (id === 'scroll') {
    const closing = pulse(time, 0.1, 0.2, 0.74, 0.84);
    const y = cy + height * 0.14 * (1 - 2 * pulse(time, 0.24, 0.68, 0.88, 1));
    for (const row of [-1, 0, 1, 2]) box(cx - width * 0.26, y + row * height * 0.44, 0.8, false);
    hand(cx + width * 0.2, y, 'fist', closing);
  } else {
    const closing = pulse(time, 0.1, 0.2, 0.7, 0.78);
    const part = pulse(time, 0.24, 0.62, 0.92, 1);
    const x = cx + width * (0.26 - 0.5 * part);
    const y = cy - height * 0.04 + height * 0.12 * part;
    context.fillStyle = 'rgba(58, 140, 255, .55)';
    context.beginPath();
    context.arc(cx - width * 0.26, cy + height * 0.1, height * 0.17, 0, Math.PI * 2);
    context.fill();
    if (time < 0.74) box(x, y, 0.8 - 0.3 * part, closing > 0.7);
    hand(x, y, 'fist', closing);
  }
}

/** הדרכה מעשית: כל שלב מסתיים רק כשהתנועה באמת הצליחה על המסך. */
export function createTutorial({ card, hands, board, say, onClose }) {
  let step = -1;
  let running = 0;
  let progress = {};
  let finishing = 0;
  let parts = {};

  const canScroll = () => document.documentElement.scrollHeight - innerHeight > SCROLL_DISTANCE + 20;
  const current = () => STEPS[step];

  function show() {
    const { id, title, text } = current();
    progress = { seenSince: null, panels: new Set(), scrolled: 0, hidden: false };
    finishing = 0;
    parts.count.textContent = `שלב ${step + 1} מתוך ${STEPS.length}`;
    parts.title.textContent = title;
    parts.text.textContent = text;
    parts.practice.hidden = id !== 'tap';
    parts.status.className = 'tutorial-status';
    say(`${title}. ${text}`);
  }

  function next() {
    step += 1;
    if (current()?.id === 'scroll' && !canScroll()) step += 1;
    if (step >= STEPS.length) finish();
    else show();
  }

  function done() {
    if (finishing) return;
    finishing = performance.now();
    parts.status.className = 'tutorial-status good';
    parts.status.textContent = 'מצוין';
  }

  /** מה רואים עכשיו, ומה כדאי לתקן. */
  function status() {
    const { count, hands: seen } = hands.view;
    if (hands.state !== 'on') return 'המצלמה כבויה';
    if (count === 0) return 'לא רואה יד. כדאי להרים אותה לגובה הכתפיים ולוודא שיש אור';
    if (seen.some((hand) => hand.atEdge)) return 'היד יוצאת מהתמונה. כדאי להתרחק קצת או לקרב אותה למרכז';
    if (current().id === 'resize' && count < 2) return 'רואה יד אחת. צריך שתי ידיים';
    if (current().goal) return current().goal(progress.panels.size);
    if (progress.hidden) return 'הפאנל הוסתר. עכשיו סגירה קצרה על הכדור תחזיר אותו';
    return count === 1 ? 'רואה יד אחת' : 'רואה שתי ידיים';
  }

  function tick(now) {
    if (!running) return;
    running = requestAnimationFrame(tick);
    if (step >= STEPS.length) return;
    drawDemo(parts.demo, current().id, (now % DEMO_MS) / DEMO_MS);
    drawPreview();
    if (finishing) {
      if (now - finishing > NEXT_AFTER_MS) next();
      return;
    }
    const text = status();
    if (parts.status.textContent !== text) parts.status.textContent = text;
    if (current().id !== 'show') return;
    if (hands.view.count === 0) progress.seenSince = null;
    else {
      progress.seenSince ??= now;
      if (now - progress.seenSince > SEEN_MS) done();
    }
  }

  function drawPreview() {
    const { stream, hands: seen } = hands.view;
    if (parts.video.srcObject !== stream) {
      parts.video.srcObject = stream;
      if (stream) parts.video.play().catch(() => {});
    }
    const context = freshCanvas(parts.overlay);
    const { clientWidth: width, clientHeight: height } = parts.overlay;
    for (const { points, closed, stale } of seen) drawHand(context, points.map((point) => ({ x: (1 - point.x) * width, y: point.y * height })), { closed, faint: stale, width: 1.5 });
  }

  function finish() {
    card.replaceChildren(
      h('header', null, h('h2', null, 'זה הכול')),
      gestureTable(),
      h('p', { class: 'hint' }, 'אישור של שליחת הודעה או מחיקה נעשה רק בעכבר או במקלדת. כשחלון אישור פתוח, הידיים מושהות.'),
      h('div', { class: 'buttons' }, h('button', { class: 'btn solid', type: 'button', onclick: close }, 'סיום'), board.changed && h('button', { class: 'btn', type: 'button', onclick: () => { board.reset(); close(); } }, 'להחזיר את הפאנלים למקום')),
    );
    say('זה הכול. אפשר לחזור להדרכה בכל רגע מההגדרות.');
    localStorage.setItem('jarvis-hands-learned', 'yes');
  }

  function close() {
    if (!running) return;
    cancelAnimationFrame(running);
    running = 0;
    step = -1;
    parts.video.srcObject = null;
    card.hidden = true;
    card.replaceChildren();
    onClose();
  }

  return {
    start() {
      close();
      parts = {
        count: h('span', { class: 'step' }),
        demo: h('canvas', { class: 'demo', 'aria-hidden': 'true' }),
        video: h('video', { playsinline: true }),
        overlay: h('canvas'),
        title: h('h2'),
        text: h('p'),
        status: h('p', { class: 'tutorial-status', role: 'status' }),
        practice: h('button', { class: 'btn practice', type: 'button', onclick: () => current()?.id === 'tap' && done() }, 'כפתור לתרגול'),
      };
      parts.video.muted = true;
      card.replaceChildren(
        h('header', null, parts.count, h('button', { class: 'x', type: 'button', 'aria-label': 'סגירת ההדרכה', onclick: close }, '×')),
        h('div', { class: 'tutorial-views' }, parts.demo, h('div', { class: 'preview', title: 'מה שהמצלמה רואה. התמונה לא נשמרת ולא נשלחת' }, parts.video, parts.overlay)),
        parts.title,
        parts.text,
        parts.practice,
        parts.status,
        h('div', { class: 'buttons' }, h('button', { class: 'btn', type: 'button', onclick: next }, 'דילוג על השלב')),
      );
      card.hidden = false;
      running = requestAnimationFrame(tick);
      step = -1;
      next();
    },
    close,
    get open() {
      return running !== 0;
    },
    /** אירועים אמיתיים מהלוח. לפיהם יודעים שהתנועה הצליחה. */
    notice(event) {
      if (!running || finishing || step < 0 || step >= STEPS.length) return;
      const { id } = current();
      if (id === 'point' && event.type === 'pointed') {
        progress.panels.add(event.panel);
        if (progress.panels.size >= 3) done();
      } else if (event.type === 'moved' && event.distance >= MOVE_DISTANCE && (id === 'grab' || (id === 'pinch' && event.pinched))) done();
      else if (id === 'resize' && event.type === 'resized' && Math.abs(event.by - 1) >= RESIZE_BY) done();
      else if (id === 'scroll' && event.type === 'scrolled') {
        progress.scrolled += event.distance;
        if (progress.scrolled >= SCROLL_DISTANCE) done();
      } else if (id === 'hide' && event.type === 'hidden') progress.hidden = true;
      else if (id === 'hide' && event.type === 'restored' && progress.hidden) done();
    },
  };
}

export const gestureTable = () =>
  h('table', { class: 'gestures' }, h('tbody', null, GESTURES.map(([gesture, action]) => h('tr', null, h('th', { scope: 'row' }, gesture), h('td', null, action)))));
