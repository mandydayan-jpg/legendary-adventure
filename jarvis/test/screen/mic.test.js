import assert from 'node:assert/strict';
import test from 'node:test';
import { clap, scene, voice, wav } from '../sounds.js';
import { LONG, openScreen } from './open-screen.js';

const RATE = 48_000;
const claps = (times) => times.map((at) => ({ at, wave: clap() }));
const says = (at) => ({ at, wave: voice({ seconds: 1.6, pitch: 190, rate: RATE, volume: 0.4 }) });
const recording = (sounds, seconds = 20) => wav(scene(sounds, { seconds, rate: RATE }), RATE);

/** הקראה וזיהוי דיבור שהבדיקה שולטת בהם. את הקול עצמו מנתח הקוד האמיתי. */
function fakeSpeech() {
  localStorage.setItem('jarvis-speech-consent', 'yes');
  const voiceOver = { spoken: [], now: null, pending: false, getVoices: () => [{ name: 'Test', lang: 'he-IL', localService: true }] };
  Object.assign(voiceOver, {
    speak(utterance) {
      this.spoken.push(utterance.text);
      this.now = utterance;
    },
    cancel() {
      this.now = null;
    },
    finish() {
      const utterance = this.now;
      this.now = null;
      utterance?.onend();
    },
  });
  Object.defineProperty(voiceOver, 'speaking', { get: () => voiceOver.now !== null });
  Object.defineProperty(window, 'speechSynthesis', { value: voiceOver });
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  window.sessions = [];
  window.SpeechRecognition = class {
    loudness = [];

    constructor() {
      window.sessions.push(this);
    }

    /** מודד מה נשמע בערוץ שהועבר לזיהוי, מהרגע שהוא נפתח. */
    start(track) {
      this.track = track ?? null;
      setTimeout(() => this.onstart());
      if (!track) return;
      const context = new AudioContext();
      const meter = context.createAnalyser();
      context.createMediaStreamSource(new MediaStream([track])).connect(meter);
      const samples = new Float32Array(meter.fftSize);
      this.timer = setInterval(() => {
        meter.getFloatTimeDomainData(samples);
        this.loudness.push(Math.max(...samples.map(Math.abs)));
      }, 40);
    }

    abort() {
      clearInterval(this.timer);
      setTimeout(() => this.onend());
    }

    hear(transcript) {
      clearInterval(this.timer);
      this.onresult({ resultIndex: 0, results: [Object.assign([{ transcript }], { isFinal: true })] });
      this.onend();
    }

    silence() {
      clearInterval(this.timer);
      this.onerror({ error: 'no-speech' });
      this.onend();
    }
  };
}
const mood = (page, value) => page.waitForSelector(`body[data-mood="${value}"]`);
const speaking = (page) => page.evaluate(() => window.speechSynthesis.speaking);
const captionHas = (page, text) => page.waitForFunction((part) => document.getElementById('caption-text').textContent.includes(part), text);

test('שתי מחיאות כף מעירות את המסך, בלי שנגעו בו קודם', LONG, async (t) => {
  const { page, problems } = await openScreen(t, { awake: false, sound: recording(claps([2.5, 2.9])) });
  await page.reload(); // בדיקות של הדפדפן נחשבות לנגיעה. טעינה חדשה מתחילה בלי נגיעה.
  await page.waitForRequest('**/api/briefing', { timeout: 20_000 });
  await page.waitForSelector('body[data-stage="active"]');
  assert.deepEqual(problems, []);
});

test('מחיאה אחת לא מעירה, והמסך מסביר מה חסר', LONG, async (t) => {
  const { page } = await openScreen(t, { awake: false, sound: recording(claps([2])) });
  await page.waitForSelector('#mic-card .state.on');
  assert.equal(await page.innerText('#wake-hint'), 'שתי מחיאות כף, לחיצה או מקש רווח');
  await page.waitForSelector('#mic-card .note');
  assert.match(await page.innerText('#mic-card .note'), /מחיאה אחת/);
  assert.equal(await page.getAttribute('body', 'data-stage'), 'standby');
});

test('מישהו מדבר: ההקראה נעצרת, מה שאמר הופך לבקשה, ואפשר להמשיך מאותו מקום', LONG, async (t) => {
  const { page, problems } = await openScreen(t, { awake: false, sound: recording([says(6)]), prepare: fakeSpeech });
  await page.click('#wake');
  await mood(page, 'speaking');
  const [first] = await page.evaluate(() => window.speechSynthesis.spoken);
  await mood(page, 'listening');
  assert.equal(await speaking(page), false);
  assert.equal(await page.innerText('#caption-text'), 'מקשיב…');

  // הזיהוי מקבל את הדיבור מתחילתו: קודם שקט קצר, ואז הקול.
  await page.waitForFunction(() => window.sessions.at(-1)?.loudness.length > 40);
  const loudness = await page.evaluate(() => window.sessions.at(-1).loudness);
  assert.ok(loudness[0] < 0.02, 'הערוץ מתחיל לפני הדיבור');
  assert.ok(loudness.slice(0, 30).some((level) => level > 0.1), 'הדיבור עצמו נשמע בערוץ');

  await page.evaluate(() => window.sessions.at(-1).hear('מה השעה'));
  await captionHas(page, 'השעה');
  await page.evaluate(() => window.speechSynthesis.finish());
  await page.click('#suggestions button:has-text("להמשיך להקריא")');
  await page.waitForFunction(() => window.speechSynthesis.speaking);
  assert.equal(await page.evaluate(() => window.speechSynthesis.spoken.at(-1)), first);
  assert.equal(await page.locator('#suggestions button:has-text("להמשיך להקריא")').count(), 0);
  assert.deepEqual(problems, []);
});

test('לא הובן מה נאמר: ההקראה נשארת עצורה, ו"תמשיך" ממשיך אותה', LONG, async (t) => {
  const { page, say } = await openScreen(t, { awake: false, sound: recording([says(6)]), prepare: fakeSpeech });
  await page.click('#wake');
  await mood(page, 'listening');
  await page.waitForFunction(() => window.sessions.length > 0);
  await page.evaluate(() => window.sessions.at(-1).silence());
  await captionHas(page, 'לא נשמע דיבור');
  assert.equal(await speaking(page), false);
  await say('תמשיך');
  await page.waitForFunction(() => window.speechSynthesis.speaking);
});

test('אחרי תשובה אפשר להמשיך לדבר בלי ללחוץ, וכשזה כבוי בהגדרות שום דיבור לא עוצר', LONG, async (t) => {
  const { page, say, request } = await openScreen(t, { sound: recording([says(7)], 12), prepare: fakeSpeech });
  await say('מה השעה');
  await mood(page, 'speaking');
  await page.evaluate(() => window.speechSynthesis.finish());
  await page.waitForFunction(() => document.getElementById('mic').textContent === 'אפשר לדבר');
  await page.waitForFunction(() => window.sessions.length === 1);
  assert.equal(await page.getAttribute('body', 'data-mood'), 'idle', 'עד שנשמעות מילים המסך לא משתנה');
  await page.evaluate(() => window.sessions[0].hear('תודה, מה התאריך'));
  await mood(page, 'speaking');

  await request('PATCH', '/api/settings', { voice: { bargeIn: false } });
  await page.waitForTimeout(500);
  await page.evaluate(() => window.speechSynthesis.finish());
  await page.waitForFunction(() => document.getElementById('mic').textContent === 'דיבור');
  await say('מה השעה');
  await page.waitForTimeout(9_000);
  assert.equal(await speaking(page), true);
});

test('אישור המיקרופון נעשה בלחיצה אחת, עם הסבר, ו"לא עכשיו" לא חוזר לשאול', LONG, async (t) => {
  const { page, problems } = await openScreen(t, { awake: false });
  assert.match(await page.innerText('#mic-card'), /נשלח אליו/);
  assert.equal(await page.innerText('#wake-hint'), 'לחיצה או מקש רווח');
  await page.click('#mic-card button:has-text("לא עכשיו")');
  await page.reload();
  await page.click('#mic-card button:has-text("להפעיל מיקרופון")');
  await page.waitForSelector('#mic-card .state.on');
  assert.equal(await page.evaluate(() => localStorage.getItem('jarvis-speech-consent')), 'yes');
  assert.deepEqual(problems, []);
});
