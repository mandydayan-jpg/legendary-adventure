import assert from 'node:assert/strict';
import test from 'node:test';
import { ClapDetector, measure } from '../public/js/clap.js';

const RATE = 48_000;

/** מקליט סצנה של 4 שניות מרעש רקע ומקולות שמתחילים בזמנים נתונים. */
function scene(sounds, { seconds = 4, noise = 0.004 } = {}) {
  let seed = 7;
  const random = () => {
    seed = (seed * 16_807) % 2_147_483_647;
    return (seed / 2_147_483_647) * 2 - 1;
  };
  const samples = Float32Array.from({ length: RATE * seconds }, () => random() * noise);
  for (const { at, wave } of sounds) {
    for (let i = 0; i < RATE && at * RATE + i < samples.length; i += 1) samples[Math.round(at * RATE) + i] += wave(i / RATE, random);
  }
  return samples.map((value) => Math.max(-1, Math.min(1, value)));
}

function hits(samples) {
  const detector = new ClapDetector();
  const found = [];
  for (let start = 0; start + 1024 < samples.length; start += Math.round(RATE * 0.015)) {
    if (detector.push(measure(samples.subarray(start, start + 1024), RATE), (start / RATE) * 1000)) found.push(start / RATE);
  }
  return found;
}

/** מחיאה: פרץ רעש קצר סביב 1.5kHz, עם הד חלש. */
const clap = (volume) => (time, random) => volume * (Math.exp(-time / 0.006) * (0.6 * random() + 0.6 * Math.sin(2 * Math.PI * 1_500 * time)) + 0.1 * Math.exp(-time / 0.12) * random());
const thump = (time) => 0.9 * Math.exp(-time / 0.03) * Math.sin(2 * Math.PI * 90 * time);
const vowel = (time) => (time < 0.35 ? 0.5 * Math.min(1, time / 0.02) * (Math.sin(2 * Math.PI * 150 * time) + 0.6 * Math.sin(2 * Math.PI * 900 * time)) : 0);

test('שתי מחיאות כף מזוהות פעם אחת, בעוצמות שונות', () => {
  for (const volume of [0.3, 0.6, 1]) assert.equal(hits(scene([{ at: 1, wave: clap(volume) }, { at: 1.35, wave: clap(volume) }])).length, 1, `עוצמה ${volume}`);
});

test('מחיאה אחת, הקלדה, מחיאות כפיים, חבטות ודיבור לא מעירים את המערכת', () => {
  const at = (times, wave) => scene(times.map((time) => ({ at: time, wave })));
  assert.equal(hits(at([1], clap(0.8))).length, 0, 'מחיאה אחת');
  assert.equal(hits(at([1, 2.2], clap(0.8))).length, 0, 'שתי מחיאות רחוקות');
  assert.equal(hits(at([1, 1.3, 1.6], clap(0.8))).length, 0, 'שלוש מחיאות');
  assert.equal(hits(at([0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.25], clap(0.8))).length, 0, 'מחיאות כפיים');
  assert.equal(hits(at([1, 1.35], thump)).length, 0, 'חבטות בשולחן');
  assert.equal(hits(at([1, 1.5], vowel)).length, 0, 'דיבור');
  assert.equal(hits(scene([])).length, 0, 'שקט');
});
