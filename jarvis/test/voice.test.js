import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

/** ההקראה של הדפדפן, בשליטה של הבדיקה: משפט נגמר רק כשקוראים ל-finish. */
const synth = {
  spoken: [],
  now: null,
  get speaking() { return this.now !== null; },
  pending: false,
  getVoices: () => [{ name: 'Test', lang: 'he-IL' }, { name: 'Other', lang: 'en-US' }],
  speak(utterance) {
    this.now = utterance;
    this.spoken.push(utterance.text);
  },
  cancel() {
    const utterance = this.now;
    this.now = null;
    if (utterance) setImmediate(() => utterance.onerror({ error: 'interrupted' }));
  },
  finish() {
    const utterance = this.now;
    this.now = null;
    utterance.onend();
  },
};
const sessions = [];
class Recognition {
  constructor() { sessions.push(this); }
  start(...given) {
    if (given.length && Recognition.refuseTracks) throw new TypeError('track');
    this.given = given;
    setImmediate(() => this.onstart());
  }
  abort() { this.fail('aborted'); }
  end() { this.onend(); }
  fail(error) {
    this.onerror({ error });
    setImmediate(() => this.onend());
  }
  hear(transcript, isFinal = true) {
    this.onresult({ resultIndex: 0, results: [Object.assign([{ transcript }], { isFinal })] });
  }
}
globalThis.window = { speechSynthesis: synth, SpeechRecognition: Recognition };
globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
const { Listener, Narrator, firstPart } = await import('../public/js/voice.js');
const { readName } = await import('../public/js/talk.js');

const settle = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));
const voice = () => ({ enabled: true, name: '', rate: 1 });
beforeEach(() => {
  synth.spoken = [];
  synth.now = null;
  sessions.length = 0;
  Recognition.refuseTracks = false;
});

/** מקריא עם מיקרופון שפועל, ורושם מה נאמר לו. */
function withMic() {
  const told = [];
  const narrator = new Narrator(voice, { on: () => true, tell: (state) => told.push(state) });
  return { narrator, told, clear: async (leaking = false) => { narrator.heard({ type: 'clear', leaking }); await settle(); } };
}

test('בלי מיקרופון כל קטע מוקרא ברצף, עד הסוף', async () => {
  const narrator = new Narrator(voice);
  const shown = [];
  const done = narrator.play([{ text: 'אחת. שתיים.' }, { text: 'שלוש.' }], { onSegment: ({ text }) => shown.push(text) });
  synth.finish();
  await settle();
  synth.finish();
  assert.equal(await done, true);
  assert.deepEqual(synth.spoken, ['אחת. שתיים.', 'שלוש.']);
  assert.deepEqual(shown, synth.spoken);
  assert.deepEqual(narrator.rest, []);
  assert.equal(narrator.speaking, false);
});

test('עם מיקרופון בודקים בין משפט למשפט אם מישהו מדבר', async () => {
  const { narrator, told, clear } = withMic();
  const done = narrator.play([{ text: 'הדולר ירד ל-3.65 שקלים. הבורסה עלתה, ומדד תל אביב 35 הוסיף אחוז.' }]);
  synth.finish();
  await settle();
  assert.deepEqual(synth.spoken, ['הדולר ירד ל-3.65 שקלים.'], 'נקודה בתוך מספר היא לא סוף משפט');
  assert.deepEqual(told, ['reading', 'check']);
  await clear();
  synth.finish();
  await settle();
  await clear();
  assert.equal(await done, true);
  assert.deepEqual(synth.spoken.slice(1), ['הבורסה עלתה, ומדד תל אביב 35 הוסיף אחוז.']);
});

test('כשההקראה נשמעת במיקרופון עוצרים לבדוק גם בפסיק, אבל לא אחרי שתי מילים', () => {
  const text = 'בבורסה בתל אביב, אחרי יום תנודתי, המדדים ננעלו בעלייה. מחר אין מסחר.';
  assert.equal(firstPart(text), 'בבורסה בתל אביב, אחרי יום תנודתי, המדדים ננעלו בעלייה.');
  assert.equal(firstPart(text, { short: true }), 'בבורסה בתל אביב, אחרי יום תנודתי,');
  assert.equal(firstPart('הוא שאל: "למה?" והלך', { short: true }), 'הוא שאל: "למה?"');
  assert.equal(firstPart('בלי סימנים'), 'בלי סימנים');
});

test('חשד שמישהו מדבר משתיק מיד, ואם אף אחד לא דיבר ממשיכים מאותה מילה', async () => {
  const { narrator, told, clear } = withMic();
  const done = narrator.play([{ text: 'מדד המחירים עלה החודש.' }]);
  synth.now.onboundary({ charIndex: 11 });
  narrator.heard({ type: 'suspect' });
  assert.equal(synth.speaking, false);
  await settle();
  assert.deepEqual(told, ['reading'], 'המיקרופון כבר בודק לבד');
  assert.equal(synth.spoken.length, 1);
  await clear(true);
  assert.deepEqual(synth.spoken, ['מדד המחירים עלה החודש.', 'עלה החודש.']);
  synth.finish();
  await settle();
  await clear(true);
  assert.equal(await done, true);
});

test('הקראה שנעצרה זוכרת מה נשאר', async () => {
  const { narrator, clear } = withMic();
  const done = narrator.play([{ text: 'אחת. שתיים. שלוש.', panel: 'news' }, { text: 'ארבע.' }]);
  synth.finish();
  await settle();
  await clear();
  assert.equal(synth.now.text, 'שתיים.');
  narrator.stop();
  assert.equal(await done, false);
  assert.equal(synth.speaking, false);
  assert.deepEqual(narrator.rest, [{ text: 'שתיים. שלוש.', panel: 'news' }, { text: 'ארבע.' }]);
});

test('בלי תשובה מהמיקרופון ההקראה לא נתקעת, ובלי רשות להשמיע קול הכתובית נשארת', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const settled = async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  };
  const step = async (ms) => {
    await settled();
    t.mock.timers.tick(ms);
    await settled();
  };
  const { narrator } = withMic();
  narrator.play([{ text: 'אחת. שתיים.' }]);
  synth.finish();
  await step(1_000);
  assert.equal(synth.spoken.length, 1);
  await step(600);
  assert.equal(synth.spoken.length, 2);
  narrator.stop();

  let ended = false;
  new Narrator(voice).play([{ text: 'שלום' }], { onEnd: () => { ended = true; } });
  synth.now.onerror({ error: 'not-allowed' });
  await step(2_000);
  assert.equal(ended, false);
  await step(300);
  assert.equal(ended, true);
});

/** מאזין שרושם את כל מה שקרה. */
function listen() {
  const log = [];
  return { log, listener: new Listener({ onState: (active) => log.push(active ? 'מקשיב' : 'סגור'), onInterim: (text) => log.push(`…${text}`), onFinal: (text) => log.push(text), onError: (message, code) => log.push(code) }) };
}

test('זיהוי דיבור מערוץ קול מוכן, פעם אחת', async () => {
  const { listener, log } = listen();
  listener.start({ track: () => 'ערוץ' });
  await settle();
  assert.deepEqual(sessions[0].given, ['ערוץ']);
  sessions[0].hear('מה', false);
  sessions[0].hear('מה השעה');
  sessions[0].end();
  assert.deepEqual(log, ['מקשיב', '…מה', 'מה השעה', 'סגור']);
  assert.equal(listener.wanted, false);
});

test('ערוץ שלא עובד מוחלף במיקרופון הרגיל', async () => {
  const { listener, log } = listen();
  Recognition.refuseTracks = true;
  listener.start({ track: () => 'ערוץ' });
  await settle();
  assert.deepEqual(sessions.map(({ given }) => given), [undefined, []]);
  sessions[1].end();

  Recognition.refuseTracks = false;
  listener.start({ track: () => 'ערוץ' });
  await settle();
  sessions[2].fail('audio-capture');
  await settle(350);
  assert.deepEqual(sessions[3].given, []);
  sessions[3].fail('audio-capture');
  await settle();
  assert.deepEqual(log.filter((entry) => entry === 'audio-capture').length, 1, 'רק תקלה במיקרופון הרגיל מוצגת');

  listener.start({ track: () => 'ערוץ' });
  await settle();
  assert.deepEqual(sessions[4].given, [], 'אחרי פעמיים בלי הצלחה לא מנסים שוב');
});

test('האזנה חדשה מחליפה את הקודמת, והאזנה רצופה נפתחת שוב לבד', async () => {
  const { listener, log } = listen();
  listener.start({ continuous: true });
  await settle();
  assert.equal(listener.running, true);
  listener.start({ track: () => 'ערוץ' });
  await settle(350);
  assert.equal(sessions.length, 2);
  assert.deepEqual(sessions[1].given, ['ערוץ']);
  sessions[0].hear('ישן');
  sessions[1].hear('חדש');
  assert.ok(!log.includes('ישן') && log.includes('חדש'));

  listener.start({ continuous: true });
  await settle(350);
  sessions[2].end();
  await settle(350);
  assert.equal(sessions.length, 4);
  listener.stop();
  await settle(350);
  assert.equal(sessions.length, 4);
});

test('השם של המערכת מופרד מהבקשה, בכל הכתיבים', () => {
  for (const text of ['ג׳רוויס מה השעה', "ג'רוויס, מה השעה", 'היי ג׳ארוויס מה השעה', 'גרביס מה השעה', 'Jarvis מה השעה', "מה השעה ג'רוויס"]) {
    assert.deepEqual(readName(text), { named: true, request: 'מה השעה' }, text);
  }
  assert.deepEqual(readName("ג'רוויס."), { named: true, request: '' });
  for (const text of ['מה השעה', 'גרביים חדשים', 'מי זה ג׳רוויסון']) assert.deepEqual(readName(text), { named: false, request: text });
});
