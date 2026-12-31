import assert from 'node:assert/strict';
import test from 'node:test';
import { BLOCK, ClapDetector } from '../public/js/clap.js';
import { clap, randomFrom, scene, voice } from './sounds.js';

const RATE = 48_000;

/** מתי נשמעה מחיאה (1) ומתי המערכת התעוררה (2). */
function listen(samples, detector = new ClapDetector(RATE)) {
  const heard = { claps: [], wakes: [] };
  for (let start = 0; start + BLOCK <= samples.length; start += BLOCK) {
    const result = detector.push(samples.subarray(start, start + BLOCK));
    if (result === 1) heard.claps.push(start / RATE);
    if (result === 2) heard.wakes.push(start / RATE);
  }
  return heard;
}

const at = (times, wave, options = {}) => scene(times.map((time) => ({ at: time, wave })), { seconds: 4, rate: RATE, ...options });
const thump = Float32Array.from({ length: RATE / 2 }, (_, i) => 0.9 * Math.exp(-i / RATE / 0.03) * Math.sin(2 * Math.PI * 90 * (i / RATE)));
const click = Float32Array.from({ length: 200 }, (_, i) => 0.15 * Math.exp(-i / 20) * Math.sin(2 * Math.PI * 9_000 * (i / RATE)));

test('שתי מחיאות מעירות פעם אחת, גם חלשות, גם ברעש וגם כשהשנייה חלשה מהראשונה', () => {
  for (const volume of [0.03, 0.1, 0.4, 1]) {
    const { claps, wakes } = listen(at([1, 1.35], clap({ volume })));
    assert.equal(wakes.length, 1, `עוצמה ${volume}`);
    assert.equal(claps.length, 2);
    assert.ok(wakes[0] > 1.35 && wakes[0] < 2.1, `התעוררה אחרי ${(wakes[0] - 1.35).toFixed(2)} שניות`);
  }
  assert.equal(listen(at([1, 1.35], clap({ volume: 0.4 }), { noise: 0.02 })).wakes.length, 1, 'רעש של מאוורר');
  assert.equal(listen(scene([{ at: 1, wave: clap({ volume: 0.5 }) }, { at: 1.5, wave: clap({ volume: 0.2, seed: 9 }) }], { seconds: 4, rate: RATE })).wakes.length, 1, 'עוצמות שונות');
});

test('מחיאות בקצב מהיר ואיטי מעירות, ורחוקות מדי זו מזו לא', () => {
  for (const gap of [0.18, 0.3, 0.5, 0.7]) assert.equal(listen(at([1, 1 + gap], clap())).wakes.length, 1, `מרווח ${gap}`);
  assert.equal(listen(at([1, 2.2], clap())).wakes.length, 0);
});

test('מחיאה אחת מדווחת אבל לא מעירה', () => {
  const { claps, wakes } = listen(at([1], clap()));
  assert.equal(claps.length, 1);
  assert.equal(wakes.length, 0);
});

test('מחיאות כפיים, חבטות, לחיצות, דיבור ושקט לא מעירים', () => {
  const silent = (samples, name) => assert.equal(listen(samples).wakes.length, 0, name);
  silent(at([1, 1.3, 1.6], clap()), 'שלוש מחיאות');
  silent(at([0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3], clap()), 'מחיאות כפיים');
  silent(at([1, 1.35], thump), 'חבטות בשולחן');
  silent(at([1, 1.2], click), 'לחיצה כפולה בעכבר');
  silent(at([0.5], voice({ seconds: 3, rate: RATE, volume: 0.6 })), 'דיבור');
  silent(at([], clap()), 'שקט');
});

test('אחרי הקלדה, קולות דומים בעוצמתם למקשים לא מעירים, ומחיאות חזקות ממנה כן', () => {
  const random = randomFrom(11);
  const key = (volume) => Float32Array.from({ length: 2_000 }, (_, i) => volume * Math.exp(-i / 100) * random());
  const keys = Array.from({ length: 20 }, (_, i) => ({ at: 0.5 + i * 0.9, wave: key(0.1 + 0.04 * random()) }));
  const pair = (time, volume) => [0, 0.35].map((gap) => ({ at: time + gap, wave: clap({ volume }) }));
  const wakes = (sounds) => listen(scene(sounds, { seconds: 25, rate: RATE })).wakes.length;
  assert.equal(wakes(keys), 0);
  assert.equal(wakes(pair(20, 0.03)), 1, 'בלי הקלדה גם מחיאות חלשות מעירות');
  assert.equal(wakes([...keys, ...pair(20, 0.03)]), 0);
  assert.equal(wakes([...keys, ...pair(20, 0.4)]), 1);
});

test('הזיהוי זהה בקצב דגימה של 44.1kHz', () => {
  const rate = 44_100;
  const detector = new ClapDetector(rate);
  const samples = scene([1, 1.35].map((time) => ({ at: time, wave: clap({ rate }) })), { seconds: 3, rate });
  let wakes = 0;
  for (let start = 0; start + BLOCK <= samples.length; start += BLOCK) wakes += Number(detector.push(samples.subarray(start, start + BLOCK)) === 2);
  assert.equal(wakes, 1);
});
