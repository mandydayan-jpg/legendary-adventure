import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { SpeechDetector, RATE } from '../public/js/speech.js';
import { SpeechModel } from '../public/js/speech-model.js';
import { clap, scene, voice } from './sounds.js';

const file = readFileSync(new URL('../public/models/silero_vad_16k.safetensors', import.meta.url));
const weights = file.buffer.slice(file.byteOffset, file.byteOffset + file.length);

/**
 * מקריא משפט אחרי משפט מול המיקרופון, כמו במסך עצמו.
 * @param echo כמה חזק ההקראה נשמעת במיקרופון. 0 כשהיא לא נשמעת בו בכלל.
 * @param person מה שהאדם אומר, ומתי הוא מתחיל (בשניות מתחילת ההקראה).
 */
function read({ echo, sentences = 8, person = null, extra = [] }) {
  const events = [];
  let now = 0;
  const detector = new SpeechDetector({ model: new SpeechModel(weights), onEvent: (event) => events.push({ ...event, at: now }) });
  const length = 1.4;
  const reading = echo > 0 ? voice({ seconds: length, pitch: 130, seed: 9, volume: echo }) : null;
  const total = 1 + sentences * (length + 1);
  const room = scene([...(person ? [{ at: 1 + person.at, wave: person.wave }] : []), ...extra], { seconds: total, rate: RATE });
  let sentence = -1;
  let playing = null; // כמה דגימות של המשפט הנוכחי כבר נשמעו
  detector.enter('off');
  for (let start = 0; start + 128 <= room.length; start += 128) {
    now = start / RATE - 1;
    if (sentence < 0 && now >= 0) [sentence, playing] = [0, 0];
    if (playing === 0) detector.enter('reading');
    const block = room.slice(start, start + 128);
    if (playing !== null) {
      if (reading) for (let i = 0; i < 128; i += 1) block[i] += reading[playing + i] ?? 0;
      playing += 128;
    }
    const before = events.length;
    detector.push(block);
    for (const { type } of events.slice(before)) {
      if (type === 'speech') return { events, speech: events.at(-1) };
      if (type === 'suspect') playing = null;
      if (type === 'clear') {
        sentence += 1;
        if (sentence === sentences) return { events, speech: null };
        playing = 0;
      }
    }
    if (playing !== null && playing >= length * RATE) {
      playing = null;
      detector.enter('check');
      // תשובה מיידית, כשההקראה בכלל לא נשמעת במיקרופון
      if (events.at(-1)?.type === 'clear' && events.length > before) {
        sentence += 1;
        if (sentence === sentences) return { events, speech: null };
        playing = 0;
      }
    }
  }
  return { events, speech: null };
}

const said = () => voice({ seconds: 1.5, pitch: 210, seed: 3, volume: 0.25 });

test('כשההקראה לא נשמעת במיקרופון, דיבור עוצר אותה תוך חצי שנייה', () => {
  const { speech, events } = read({ echo: 0, person: { at: 5, wave: said() } });
  assert.ok(speech.at > 5 && speech.at < 5.5, `זוהה אחרי ${(speech.at - 5).toFixed(2)} שניות`);
  assert.equal(speech.ago, 600);
  assert.ok(events.some(({ type, leaking }) => type === 'clear' && !leaking));
});

test('ההקראה נשמעת במיקרופון: היא לא עוצרת את עצמה, ודיבור חזק ממנה עוצר אותה', () => {
  const alone = read({ echo: 0.08 });
  assert.equal(alone.speech, null);
  assert.ok(alone.events.filter(({ type }) => type === 'suspect').length <= 1);
  assert.ok(alone.events.filter(({ type }) => type === 'clear').every(({ leaking }) => leaking));

  const { speech } = read({ echo: 0.03, person: { at: 5, wave: said() } });
  assert.ok(speech.at > 5 && speech.at < 6.5, `זוהה אחרי ${(speech.at - 5).toFixed(2)} שניות`);
  assert.ok(speech.ago <= 600, 'מקשיבים רק מהרגע שההקראה השתתקה');
});

test('מחיאות, דפיקות ורעש לא נחשבים לדיבור', () => {
  const knocks = [2, 2.4, 5, 7.3, 9].map((at) => ({ at, wave: clap({ volume: 0.6, rate: RATE }) }));
  assert.equal(read({ echo: 0, extra: knocks }).speech, null);
  assert.equal(read({ echo: 0.05, extra: knocks }).speech, null);
});

test('בשקט שאחרי תשובה מקשיבים עד שאומרים להפסיק', () => {
  const events = [];
  const detector = new SpeechDetector({ model: new SpeechModel(weights), onEvent: (event) => events.push(event) });
  const push = (samples) => {
    for (let start = 0; start + 128 <= samples.length; start += 128) detector.push(samples.subarray(start, start + 128));
  };
  const quiet = scene([], { seconds: 2, rate: RATE });
  const talking = scene([{ at: 0.2, wave: said() }], { seconds: 2, rate: RATE });
  push(quiet);
  detector.enter('check');
  push(quiet);
  assert.deepEqual(events.map(({ type }) => type), ['clear']);
  push(talking);
  assert.deepEqual(events.map(({ type }) => type), ['clear', 'speech']);
  assert.ok(events[1].ago <= 600);
  detector.enter('off');
  push(talking);
  assert.equal(events.length, 2);
});
