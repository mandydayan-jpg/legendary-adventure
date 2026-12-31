import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { SmoothPoint } from '../public/js/hands/filter.js';
import { anchor, readPose } from '../public/js/hands/pose.js';
import { HandTracker, ZONE } from '../public/js/hands/tracker.js';

// נקודות שהמנוע מדד על תמונות של ידיים אמיתיות.
const { hands } = JSON.parse(readFileSync(new URL('./fixtures/hands.json', import.meta.url), 'utf8'));
const asPoint = ([x, y, z]) => ({ x, y, z });
const samples = hands.map((hand) => ({ ...hand, points: hand.points.map(asPoint), world: hand.world.map(asPoint) }));
const sample = (kind) => samples.find((hand) => hand.kind === kind);

const WINDOW = { width: 1000, height: 500 };
const FRAME = 33;

/** מזיז יד אמיתית כך שהנקודה שלה תהיה על מקום מסוים במסך. */
function handAt(kind, x, y) {
  const { points, world, aspect } = sample(kind);
  const from = anchor(points);
  const to = { x: 1 - (ZONE.left + (x / WINDOW.width) * (ZONE.right - ZONE.left)), y: ZONE.top + (y / WINDOW.height) * (ZONE.bottom - ZONE.top) };
  // היד מוקטנת, כדי שתהיה במרחק רגיל מהמצלמה ושתי ידיים ייכנסו לתמונה.
  const size = 0.3;
  return { world, aspect, points: points.map((point) => ({ x: to.x + (point.x - from.x) * size, y: to.y + (point.y - from.y) * size, z: point.z * size })) };
}

function play(tracker, clock, frames, ...found) {
  let seen;
  for (let i = 0; i < frames; i += 1) {
    clock.time += FRAME;
    seen = tracker.update(found, { time: clock.time, aspect: sample('open').aspect });
  }
  return seen;
}

test('יד פתוחה, אגרוף וצביטה מזוהים נכון על ידיים אמיתיות', () => {
  for (const { kind, name, points, world, aspect } of samples) {
    const { closed, pinched } = readPose({ points, world }, { aspect });
    assert.equal(closed, kind === 'fist' || kind === 'pinch', name);
    if (kind === 'pinch') assert.ok(pinched, name);
    if (kind === 'open') assert.ok(!pinched, name);
  }
});

test('יד פתוחה משחררת גם כשהיא כבר החזיקה משהו', () => {
  for (const { points, world, aspect, name } of samples.filter(({ kind }) => kind === 'open')) {
    assert.equal(readPose({ points, world }, { aspect, closed: true }).closed, false, name);
  }
});

test('הסמן מגיע למקום הנכון, וההכוונה הפוכה כמו במראה', () => {
  const tracker = new HandTracker(() => WINDOW);
  const clock = { time: 0 };
  const [hand] = play(tracker, clock, 40, handAt('open', 700, 200));
  assert.ok(Math.abs(hand.x - 700) < 1 && Math.abs(hand.y - 200) < 1, `${hand.x},${hand.y}`);
  assert.equal(hand.closed, false);
});

test('יד חדשה פועלת רק כשהיא נראית בשתי תמונות ברצף', () => {
  const tracker = new HandTracker(() => WINDOW);
  const clock = { time: 0 };
  assert.equal(play(tracker, clock, 1, handAt('open', 500, 200)).length, 0);
  assert.equal(play(tracker, clock, 1, handAt('open', 500, 200)).length, 1);
});

test('תמונה אחת שגויה לא תופסת ולא מפילה', () => {
  const tracker = new HandTracker(() => WINDOW);
  const clock = { time: 0 };
  play(tracker, clock, 5, handAt('open', 500, 200));
  assert.equal(play(tracker, clock, 1, handAt('fist', 500, 200))[0].closed, false);
  assert.equal(play(tracker, clock, 1, handAt('open', 500, 200))[0].closed, false);
  assert.equal(play(tracker, clock, 4, handAt('fist', 500, 200))[0].closed, true);
  assert.equal(play(tracker, clock, 1, handAt('open', 500, 200))[0].closed, true);
  assert.equal(play(tracker, clock, 1, handAt('fist', 500, 200))[0].closed, true);
  assert.equal(play(tracker, clock, 5, handAt('open', 500, 200))[0].closed, false);
});

test('בזמן שהיד נפתחת הסמן לא זז', () => {
  const tracker = new HandTracker(() => WINDOW);
  const clock = { time: 0 };
  play(tracker, clock, 40, handAt('open', 500, 200));
  const [holding] = play(tracker, clock, 40, handAt('fist', 500, 200));
  const [opening] = play(tracker, clock, 1, handAt('open', 540, 230));
  assert.deepEqual([opening.x, opening.y], [holding.x, holding.y]);
});

test('שתי ידיים שומרות על הזהות שלהן, גם כשהסדר שלהן בתוצאה מתחלף', () => {
  const tracker = new HandTracker(() => WINDOW);
  const clock = { time: 0 };
  const near = handAt('open', 200, 200);
  const far = handAt('fist', 800, 300);
  const before = play(tracker, clock, 10, near, far);
  const after = play(tracker, clock, 10, far, near);
  assert.equal(before.length, 2);
  const at = (list, x) => list.find((hand) => Math.abs(hand.x - x) < 60)?.id;
  assert.ok(at(before, 200) && at(before, 800));
  assert.equal(at(before, 200), at(after, 200));
  assert.equal(at(before, 800), at(after, 800));
});

test('אותה יד שזוהתה פעמיים נחשבת לאחת', () => {
  const tracker = new HandTracker(() => WINDOW);
  assert.equal(play(tracker, { time: 0 }, 5, handAt('open', 500, 200), handAt('open', 506, 203)).length, 1);
});

test('יד שנעלמה לרגע נשארת, ואחרי זמן ארוך יותר נעלמת', () => {
  const tracker = new HandTracker(() => WINDOW);
  const clock = { time: 0 };
  const [{ id }] = play(tracker, clock, 10, handAt('fist', 500, 200));
  const [missing] = play(tracker, clock, 5);
  assert.deepEqual([missing.id, missing.closed, missing.stale], [id, true, true]);
  assert.equal(play(tracker, clock, 12).length, 0);
});

test('החלקה: רעד קטן כמעט נעלם, ותנועה מהירה מגיעה ליעד', () => {
  const still = new SmoothPoint();
  const xs = [];
  for (let i = 0; i < 90; i += 1) xs.push(still.push({ x: 500 + (i % 2 ? 4 : -4), y: 300 }, i * FRAME).x);
  const settled = xs.slice(45);
  assert.ok(Math.max(...settled) - Math.min(...settled) < 2.5, 'הרעד היה 8 פיקסלים');
  const moving = new SmoothPoint();
  let last;
  for (let i = 0; i <= 15; i += 1) last = moving.push({ x: i * 60, y: 0 }, i * FRAME);
  assert.ok(900 - last.x < 90, `פיגור של ${900 - last.x} פיקסלים במהירות גבוהה`);
});
