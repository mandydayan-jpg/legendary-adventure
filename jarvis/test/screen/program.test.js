/** המסך כשהוא פתוח בחלון של התוכנה. את החלון עצמו בודקים start-file.js ו-install-file.js, במחשב אמיתי. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { LONG, openScreen } from './open-screen.js';
import { claps, fakeSpeech, mood, recording, says } from './speech.js';

/** פותח את המסך כמו שהתוכנה פותחת אותו, ורושם מה הוא ביקש ממנה. */
async function openWindow(t, options = {}) {
  const asked = [];
  const program = {
    platform: {}, attach() {}, info: () => ({ browser: 'chrome', others: ['edge'] }), owns: (place) => place === 'window',
    act: async (what) => {
      asked.push(what);
      return { ok: true };
    },
  };
  const screen = await openScreen(t, { query: '?program=window', program, ...options });
  return { ...screen, asked, hasAsked: (times) => until(() => asked.length >= times) };
}

async function until(check) {
  const end = Date.now() + 20_000;
  while (!check()) {
    assert.ok(Date.now() < end, 'זה לא קרה בזמן');
    await sleep(50);
  }
}

/** החלון ממוזער או חוזר. בבדיקה אין חלון אמיתי, ולכן רק הדף מקבל את ההודעה. */
const setAway = (page, away) => page.evaluate((hidden) => {
  Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}, away);

test('מזעור ויציאה: בכפתורים ובמשפט, ממסך ההמתנה ומהמסך הפעיל', LONG, async (t) => {
  const { page, say, wake, asked, hasAsked, problems } = await openWindow(t, { awake: false });
  await page.click('#standby button:has-text("מזעור")');
  await wake();
  await page.click('#topbar button:has-text("מזעור")');
  await hasAsked(2);
  await say('תמזער את החלון');
  await hasAsked(3);
  await page.click('#topbar button:has-text("יציאה")');
  await hasAsked(4);
  await say('תסגור את ג׳רוויס');
  await hasAsked(5);
  assert.deepEqual(asked.map((what) => what.do), ['hide', 'hide', 'hide', 'exit', 'exit']);
  assert.deepEqual(problems, []);
});

test('כתבה נפתחת בדפדפן הרגיל, ולא בתוך החלון', LONG, async (t) => {
  const { page, asked, hasAsked } = await openWindow(t);
  const link = page.locator('#board a[target="_blank"]').first();
  const url = await link.evaluate((element) => element.href);
  await link.click();
  await hasAsked(1);
  assert.deepEqual(asked, [{ do: 'open', url }]);
  assert.equal(page.context().pages().length, 1);
});

test('WhatsApp נפתח מהשרת אחרי שני אישורים, כי החלון עצמו לא מחובר אליו', LONG, async (t) => {
  const { page, say, calls } = await openWindow(t);
  await say('שלח וואטסאפ ל-0501234567: אני בדרך');
  await page.click('#approve-first:enabled');
  await page.waitForSelector('#approve-second:enabled');
  assert.deepEqual(calls, []);
  await page.click('#approve-second');
  await until(() => calls.length);
  assert.match(calls[0][1], /^https:\/\/wa\.me\/972501234567\?text=/);
  assert.deepEqual(await page.evaluate(() => window.opened), []);
});

test('החלון ממוזער: שתי מחיאות כף מחזירות אותו', LONG, async (t) => {
  const { page, asked, hasAsked } = await openWindow(t, { sound: recording(claps([7, 7.4])) });
  await setAway(page, true);
  await hasAsked(1);
  assert.deepEqual(asked, [{ do: 'show' }]);
  assert.equal(await page.getAttribute('body', 'data-stage'), 'active');
});

test('החלון ממוזער באמצע ההקראה: דיבור עוצר אותה, והשם מחזיר את החלון', LONG, async (t) => {
  const { page, asked, hasAsked } = await openWindow(t, { awake: false, sound: recording([says(8)]), prepare: fakeSpeech });
  await page.click('#wake');
  await mood(page, 'speaking');
  await setAway(page, true);
  await mood(page, 'listening');
  assert.equal(await page.evaluate(() => window.speechSynthesis.speaking), false);
  await page.waitForFunction(() => window.sessions.length > 0);
  await page.evaluate(() => window.sessions.at(-1).hear('ג\'רוויס'));
  await hasAsked(1);
  assert.deepEqual(asked, [{ do: 'show' }]);
});

test('כשהמסך גלוי מחיאות כף לא עושות כלום אחרי שהוא התעורר', LONG, async (t) => {
  const { page, asked } = await openWindow(t, { sound: recording(claps([5, 5.4])) });
  await page.waitForTimeout(8_000);
  assert.deepEqual(asked, []);
});

test('המיקרופון נחסם: החלון נפתח מחדש ושואל שוב', LONG, async (t) => {
  const { page, asked, hasAsked } = await openWindow(t, { awake: false });
  await page.context().grantPermissions([]); // חוסם הכול
  await page.reload();
  await page.click('#mic-card button:has-text("לשאול אותי שוב")');
  await hasAsked(1);
  assert.deepEqual(asked, [{ do: 'askAgain' }]);
});

test('בהגדרות בוחרים איזה דפדפן מפעיל את החלון', LONG, async (t) => {
  const { page, asked, hasAsked } = await openWindow(t);
  await page.click('#open-settings');
  await page.selectOption('#drawer label:has-text("מי מפעיל אותו") select', 'edge');
  await hasAsked(1);
  assert.deepEqual(asked, [{ do: 'switch', browser: 'edge' }]);
});

test('בלי Chrome ובלי Edge המסך נפתח בדפדפן הרגיל, וכתוב מה חסר', LONG, async (t) => {
  const { page, asked, hasAsked } = await openWindow(t, { query: '?program=tab', awake: false });
  assert.match(await page.innerText('#boot'), /מסך מלא: צריך Chrome או Edge/);
  await page.click('#standby button:has-text("יציאה")');
  await hasAsked(1);
  assert.deepEqual(asked, [{ do: 'exit' }]);
  await page.waitForSelector('text=ג׳רוויס נסגר');
});

test('לשונית שנשארה פתוחה בדפדפן משתתקת כשהתוכנה נפתחת', LONG, async (t) => {
  const { page, base } = await openWindow(t, { query: '' });
  assert.equal(await page.locator('.window-buttons button').count(), 0);
  const own = await page.context().newPage();
  await own.goto(`${base}/?program=window`);
  await page.waitForURL('**/elsewhere.html');
  assert.match(await page.innerText('body'), /פתוח במסך אחר/);
  await own.waitForSelector('#standby button:has-text("יציאה")');
});
