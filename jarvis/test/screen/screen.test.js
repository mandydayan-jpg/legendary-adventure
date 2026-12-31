/**
 * בדיקות של המסך בדפדפן אמיתי, מול שרת עם נתוני בדיקה.
 * הרצה: npm run test:screen
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { aiCalls, aiSays, fakeAi } from '../helpers.js';
import { LONG, openScreen } from './open-screen.js';

test('המסך מתעורר ומציג סיפורים ומחירים, בלי תקלות ובלי לפנות לאתרים אחרים', LONG, async (t) => {
  const { page, server, outside, problems } = await openScreen(t, { awake: false });
  assert.equal(await page.getAttribute('body', 'data-stage'), 'standby');
  await page.click('#wake');
  await page.waitForSelector('[data-panel="news"].is-focus');
  const [story] = server.news.getSnapshot().top;
  const [index] = server.markets.getSnapshot().overview;
  const text = await page.innerText('#board');
  assert.ok(text.includes(story.title));
  assert.ok(text.includes(`${story.outlets.length} מקורות`));
  assert.ok(text.includes(index.quote.price.toLocaleString('en-US', { minimumFractionDigits: 2 })));
  assert.match(await page.innerText('#caption-text'), /\S/);
  assert.deepEqual(outside, []);
  assert.deepEqual(problems, []);
});

test('הודעה נפתחת לשליחה רק אחרי שתי לחיצות אמיתיות', LONG, async (t) => {
  const { page, say, clickByCode, server, problems } = await openScreen(t);
  const state = () => server.engine.list()[0].state;
  await say('שלח וואטסאפ ל-0501234567: אני בדרך');
  await page.waitForSelector('#approve-first:enabled');
  await clickByCode('#approve-first');
  await page.waitForTimeout(300);
  assert.equal(state(), 'awaiting_first', 'לחיצה מקוד לא מאשרת');

  await page.click('#approve-first');
  assert.equal(await page.isDisabled('#approve-second'), true, 'האישור השני לא זמין מיד');
  await page.waitForSelector('#approve-second:enabled');
  await clickByCode('#approve-second');
  await page.waitForTimeout(300);
  assert.equal(state(), 'awaiting_second');
  assert.deepEqual(await page.evaluate(() => window.opened), []);

  await page.click('#approve-second');
  await page.waitForFunction(() => window.opened.length === 1);
  const url = new URL((await page.evaluate(() => window.opened))[0]);
  assert.equal(url.origin + url.pathname, 'https://wa.me/972501234567');
  assert.equal(url.searchParams.get('text'), 'אני בדרך');
  assert.equal(state(), 'handed_off');
  assert.deepEqual(problems, []);
});

test('כמה בקשות במשפט אחד: התוצאות מופיעות יחד, והאישורים מגיעים בזה אחר זה', LONG, async (t) => {
  const { page, say, server, problems } = await openScreen(t);
  server.contacts.save({ name: 'אמא', phone: '0501234567' });
  await say('מה המחיר של אנבידיה ומה מצב הביטקוין');
  await page.waitForSelector('#spotlight[open]');
  assert.deepEqual(await page.locator('#spotlight h3').allInnerTexts(), ['אנבידיה', 'ביטקוין']);
  assert.equal(await page.locator('#spotlight .big-quote').count(), 2);

  await say('תכבה את המחשב ותשלח לאמא שאני בדרך');
  await page.waitForSelector('#approval[open]');
  assert.match(await page.innerText('#approval'), /כיבוי המחשב/);
  await page.click('#approval .cancel');
  await page.waitForFunction(() => document.getElementById('approval').innerText.includes('אני בדרך'));
  await page.click('#approval .cancel');
  await page.waitForSelector('#approval:not([open])', { state: 'attached' });
  assert.deepEqual(server.engine.list().map(({ state }) => state), ['cancelled', 'cancelled']);
  assert.deepEqual(problems, []);
});

test('סיפור של תחום מודגש בפאנל שבו הוא מופיע', LONG, async (t) => {
  const { page, say } = await openScreen(t);
  await say('מה חדש בכלכלה');
  await page.waitForSelector('.panel.is-focus .story.is-focus');
});

test('הצעה של ה-AI מסומנת, הכפתור נעול ברגע הראשון, וביטול עוצר אותה', LONG, async (t) => {
  const ai = await fakeAi(t, [aiCalls(['create_note', { text: 'לקנות חלב' }]), aiSays('הפתק לא נשמר.')]);
  const { page, say, request, server } = await openScreen(t, { createBrain: ai.createBrain });
  await request('PATCH', '/api/settings', { ai: { apiKey: 'sk-test' } });
  await say('תזכור בשבילי שצריך לקנות חלב מחר');
  await page.waitForSelector('#approve-first');
  assert.equal(await page.isDisabled('#approve-first'), true);
  assert.match(await page.innerText('#approval'), /נוסחה על ידי ה-AI/);
  assert.match(await page.innerText('#approval'), /לקנות חלב/);
  await page.click('#approval .cancel');
  await page.waitForFunction(() => document.getElementById('caption-text').textContent.includes('לא נשמר'));
  assert.equal(await page.innerText('#caption-who'), 'AI');
  assert.equal(server.engine.list()[0].state, 'cancelled');
});

test('חיבור AI: מהבקשה ועד שאלה אמיתית, ותקלה בחשבון מוסברת ליד השדה', LONG, async (t) => {
  const refused = (status, type) => ({ status, type: 'error', error: { type, message: 'x' } });
  const ai = await fakeAi(t, [refused(401, 'authentication_error'), refused(402, 'billing_error'), aiSays('OK'), aiSays('מידע כללי, בלי מקור שנבדק: ריבית היא המחיר של הלוואה.')]);
  const { page, say, outside } = await openScreen(t, { createBrain: ai.createBrain });
  const boot = () => page.locator('#boot li').allTextContents();
  const connect = async (key) => {
    await page.fill('#drawer input[type=password]', key);
    await page.click('#drawer .steps button[type=submit]');
  };
  assert.ok((await boot()).includes('AI: לא מחובר'));

  await say('תחבר לי ai');
  await page.waitForSelector('#drawer[open] .steps');
  assert.deepEqual(await page.locator('#drawer .steps a').evaluateAll((links) => links.map(({ href, target }) => [href, target])), [
    ['https://platform.claude.com/', '_blank'], ['https://platform.claude.com/spending/billing', '_blank'], ['https://platform.claude.com/keys/api-keys', '_blank'],
  ]);
  assert.equal(await page.isVisible('#drawer .buttons'), false);

  await connect('המפתח שלי');
  await page.waitForSelector('#drawer [role=status].warning');
  assert.match(await page.innerText('#drawer [role=status]'), /מפתח מכיל רק אותיות באנגלית/);
  assert.equal(ai.requests.length, 0);

  await connect('sk-ant-partial');
  await page.waitForFunction(() => document.querySelector('#drawer [role=status]').textContent.includes('מפתח ה-AI לא התקבל'));
  assert.equal(await page.inputValue('#drawer input[type=password]'), '');

  // המפתח נכון, אבל עוד אין יתרה. אחרי שמוסיפים אותה מספיק ללחוץ על הבדיקה, בלי להדביק שוב.
  await connect('sk-ant-right');
  await page.waitForFunction(() => document.querySelector('#drawer [role=status]').textContent.includes('אין יתרה'));
  assert.ok((await boot()).includes('AI: לא עובד, הסיבה בהגדרות'));
  await page.click('#drawer .buttons button');
  await page.waitForSelector('#drawer .state.on');
  assert.match(await page.innerText('#drawer .state'), /ה-AI מחובר\. הבדיקה הצליחה\./);
  assert.ok((await boot()).includes('AI: מחובר'));
  assert.deepEqual(ai.requests.map(({ headers }) => headers.authorization), ['Bearer sk-ant-partial', 'Bearer sk-ant-right', 'Bearer sk-ant-right']);
  assert.equal(await page.isChecked('#drawer .switch'), false, 'תקצירים אוטומטיים מתחילים כבויים');

  // לחיצה על דוגמה רק ממלאת את שורת הבקשה. השליחה נשארת לפי בחירה.
  await page.click('#drawer .examples button:has-text("ריבית")');
  await page.waitForSelector('#drawer:not([open])', { state: 'attached' });
  assert.equal(ai.requests.length, 3);
  await page.press('#command-text', 'Enter');
  await page.waitForFunction(() => document.getElementById('caption-text').textContent.includes('המחיר של הלוואה'));
  assert.equal(await page.innerText('#caption-who'), 'AI');
  assert.deepEqual(outside, [], 'הדפדפן עצמו לא פונה לשום אתר');
});

test('הודעה מופיעה גם כשחלון ההגדרות פתוח, לידו ולא מאחוריו', LONG, async (t) => {
  const { page } = await openScreen(t);
  await page.click('#open-settings');
  await page.click('#drawer nav button:has-text("אנשי קשר")');
  await page.fill('#drawer input[name=name]', 'דנה');
  await page.fill('#drawer input[name=phone]', '12');
  await page.click('#drawer form button[type=submit]');
  await page.waitForSelector('#toasts:popover-open .toast.bad');
  const toast = await page.locator('#toasts .toast').boundingBox();
  const drawer = await page.locator('#drawer').boundingBox();
  assert.ok(toast.x >= drawer.x + drawer.width, 'ההודעה לא מכסה את הטופס');
  const shown = await page.screenshot({ clip: toast });
  await page.evaluate(() => document.querySelector('#toasts .toast').remove());
  assert.notDeepEqual(await page.screenshot({ clip: toast }), shown, 'באמת רואים אותה');
});

test('פאנל נגרר, נשאר במקום אחרי טעינה מחדש, וחוזר בלחיצה על סידור', LONG, async (t) => {
  const { page, wake } = await openScreen(t);
  const place = async () => {
    const { x, y } = await page.locator('[data-panel="markets"]').boundingBox();
    return [Math.round(x), Math.round(y)];
  };
  const start = await place();
  const handle = await page.locator('[data-panel="markets"] .handle').boundingBox();
  const from = [handle.x + handle.width / 2, handle.y + handle.height / 2];
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(from[0] - 150, from[1] + 90, { steps: 8 });
  await page.mouse.up();
  const moved = await place();
  assert.deepEqual([moved[0] - start[0], moved[1] - start[1]], [-150, 90]);
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll('.panel').length > 5);
  await wake();
  assert.deepEqual(await place(), moved);
  await page.click('#tidy');
  await page.waitForFunction(([x, y]) => {
    const box = document.querySelector('[data-panel="markets"]').getBoundingClientRect();
    return Math.abs(box.x - x) < 2 && Math.abs(box.y - y) < 2;
  }, start);
});
