import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_SCALE, MIN_SCALE, arrange, columnsFor, keepReachable, moveGrab, moveStretch, startGrab, startStretch } from '../public/js/layout.js';

const near = (a, b, message) => assert.ok(Math.abs(a - b) < 0.001, `${message ?? ''} ${a} ≠ ${b}`);

test('מספר העמודות לפי רוחב הלוח', () => {
  assert.deepEqual([320, 700, 1384, 1864, 5000].map(columnsFor), [1, 2, 4, 5, 6]);
});

test('הסידור האוטומטי: מימין לשמאל, בלי חפיפות ובלי חריגה', () => {
  const items = [{ id: 'news', span: 2, height: 700 }, { id: 'a', span: 1, height: 500 }, { id: 'b', span: 1, height: 200 }, { id: 'c', span: 1, height: 180 }, { id: 'd', span: 1, height: 90 }, { id: 'e', span: 2, height: 60 }];
  for (const width of [340, 700, 1384, 1864]) {
    const { places, height } = arrange(items, { width, gap: 20 });
    const boxes = items.map(({ id, height: tall }) => ({ id, tall, ...places.get(id) }));
    near(boxes[0].x + boxes[0].width, width, 'הפאנל הראשון צמוד לימין');
    for (const [i, one] of boxes.entries()) {
      assert.ok(one.x >= -0.001 && one.x + one.width <= width + 0.001, `${one.id} חורג ברוחב ${width}`);
      assert.ok(one.y + one.tall <= height + 0.001);
      for (const other of boxes.slice(i + 1)) {
        const apart = one.x + one.width <= other.x + 0.001 || other.x + other.width <= one.x + 0.001 || one.y + one.tall <= other.y + 0.001 || other.y + other.tall <= one.y + 0.001;
        assert.ok(apart, `${one.id} ו-${other.id} חופפים ברוחב ${width}`);
      }
    }
  }
});

test('תפיסה: הנקודה שתפסו נשארת מתחת ליד', () => {
  const place = { x: 100, y: 50, scale: 1.5 };
  const grab = startGrab(place, { x: 160, y: 80 });
  assert.deepEqual(moveGrab(grab, { x: 160, y: 80 }), place);
  assert.deepEqual(moveGrab(grab, { x: 260, y: 30 }), { x: 200, y: 0, scale: 1.5 });
});

test('שתי ידיים: כל יד נשארת מעל אותה נקודה בפאנל', () => {
  const place = { x: 100, y: 100, scale: 1 };
  const [a, b] = [{ x: 150, y: 200 }, { x: 350, y: 200 }];
  const stretch = startStretch(place, a, b);
  const next = moveStretch(stretch, { x: 100, y: 240 }, { x: 400, y: 240 });
  near(next.scale, 1.5);
  // הנקודה שהייתה מתחת ליד הראשונה: 50 פיקסלים מהקצה השמאלי של הפאנל.
  near(next.x + 50 * next.scale, 100);
  near(next.y + 100 * next.scale, 240);
});

test('הגודל נשאר בגבולות', () => {
  const stretch = startStretch({ x: 0, y: 0, scale: 1 }, { x: 0, y: 0 }, { x: 100, y: 0 });
  assert.equal(moveStretch(stretch, { x: 0, y: 0 }, { x: 5000, y: 0 }).scale, MAX_SCALE);
  assert.equal(moveStretch(stretch, { x: 0, y: 0 }, { x: 1, y: 0 }).scale, MIN_SCALE);
});

test('פאנל שנגרר החוצה חוזר למקום שאפשר לתפוס', () => {
  const size = { width: 300, boardWidth: 1000 };
  assert.deepEqual(keepReachable({ x: -900, y: -50, scale: 1 }, size), { x: -180, y: 0, scale: 1 });
  assert.deepEqual(keepReachable({ x: 5000, y: 40, scale: 1 }, size), { x: 880, y: 40, scale: 1 });
  assert.deepEqual(keepReachable({ x: 400, y: 40, scale: 1 }, size), { x: 400, y: 40, scale: 1 });
});
