import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { Assistant } from '../server/assistant/assistant.js';
import { MarketsService } from '../server/markets/service.js';
import { NewsService } from '../server/news/service.js';
import { NOW, chart, fakeComputer, fakeFetch, googleItem, rss, rssItem, searchUrl } from './helpers.js';

const feed = (id, name, url, category, specific = false) => ({ id, name, url, kind: 'rss', lang: 'he', category, specific });
const SOURCES = [
  feed('a', 'אתר א', 'https://a.example/rss', 'israel'),
  feed('b', 'אתר ב', 'https://b.example/rss', 'israel'),
  feed('c', 'אתר ג', 'https://c.example/rss', 'israel'),
];
const story = (host, title) => rssItem({ title, link: `https://${host}.example/1` });
const BIG = 'רעידת אדמה חזקה הורגשה באזור ים המלח ובירושלים';

function setup(t, { quotes = {}, feeds = true, routes = {}, platform } = {}) {
  const computer = fakeComputer(t, platform);
  const fetchImpl = fakeFetch({
    ...(feeds ? { 'https://a.example/rss': rss([story('a', BIG), story('a', 'סיפור קטן שמופיע רק כאן')]), 'https://b.example/rss': rss([story('b', BIG)]), 'https://c.example/rss': rss([story('c', BIG)]) } : {}),
    ...Object.fromEntries(Object.entries(quotes).map(([symbol, meta]) => [
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=5m&includePrePost=false`,
      new Response(JSON.stringify(chart(symbol, meta)), { headers: { 'content-type': 'application/json' } }),
    ])),
    ...routes,
  });
  const news = new NewsService({ settings: computer.settings, fetchImpl, sources: SOURCES, now: () => NOW });
  const markets = new MarketsService({ settings: computer.settings, fetchImpl, now: () => NOW });
  const assistant = new Assistant({ ...computer, news, markets, now: () => NOW });
  return { ...computer, news, markets, assistant, textOf: async (command) => (await assistant.handle(command)).segments.map((segment) => segment.text).join(' ') };
}

test('תדריך: רק סיפור גדול, עם המקורות, ורק נתונים שנטענו', async (t) => {
  const app = setup(t, { quotes: { '^GSPC': { regularMarketPrice: 101.5 }, 'ILS=X': { currency: 'ILS' } } });
  await Promise.all([app.news.refresh(), app.markets.refresh()]);
  const text = await app.textOf('מה חדש');
  assert.match(text, new RegExp(BIG));
  assert.match(text, /לפי אתר א, אתר ב ועוד מקור אחד/);
  assert.doesNotMatch(text, /סיפור קטן/);
  assert.match(text, /S&P 500, עלייה של 1\.50%/);
  assert.doesNotMatch(text, /ביטקוין|זהב/, 'נכס בלי נתון לא מוזכר');
});

test('בלי חיבור: התדריך אומר שאין נתונים ולא ממציא', async (t) => {
  const app = setup(t, { feeds: false });
  await Promise.all([app.news.refresh(), app.markets.refresh()]);
  const text = await app.textOf('תדריך');
  assert.match(text, /אין כרגע חיבור למקורות החדשות/);
  assert.match(text, /אין כרגע נתונים מהשווקים/);
  assert.doesNotMatch(text, /\d+\.\d+%/);
});

test('מחיר מגיע עם יחידה, שינוי ושעה, וסימול שלא קיים מדווח', async (t) => {
  const app = setup(t, {
    quotes: { NVDA: {} },
    routes: { 'https://query1.finance.yahoo.com/v8/finance/chart/ZZZZ?range=1d&interval=5m&includePrePost=false': new Response(JSON.stringify({ chart: { result: null, error: { code: 'Not Found' } } }), { status: 404 }) },
  });
  assert.match(await app.textOf('מה המחיר של NVDA'), /^אנבידיה: 105\.00 דולר, עלייה של 5\.00% מהסגירה הקודמת\. נכון לשעה \d\d:\d\d\.$/);
  assert.match(await app.textOf('מה המחיר של ZZZZ'), /הסימול ZZZZ לא נמצא/);
  assert.match(await app.textOf('מה המחיר של TSLA'), /אין כרגע נתון על TSLA/);
});

test('רשימת מעקב דרך פקודה, ושם לא מוכר לא מנוחש', async (t) => {
  const app = setup(t, { quotes: { NVDA: {} } });
  assert.match(await app.textOf('הוסף את אנבידיה לרשימת המעקב'), /אנבידיה \(NVDA\) ברשימת המעקב/);
  assert.deepEqual(app.settings.get().watchlist, [{ symbol: 'NVDA', name: 'אנבידיה' }]);
  assert.match(await app.textOf('הוסף את חברת בלבולים לרשימת המעקב'), /לא מוכר לי/);
  assert.match(await app.textOf('הסר את אנבידיה מהרשימה'), /הוסר/);
  assert.deepEqual(app.settings.get().watchlist, []);
});

test('חדשות על נושא, ופתיחת כתבה לפי מספר', async (t) => {
  const article = (title, link, outlet = 'גלובס', outletUrl = 'https://www.globes.co.il', hours = 1) => googleItem({ title, outlet, outletUrl, link: `https://news.google.com/${link}`, date: new Date(NOW - hours * 3_600_000).toUTCString() });
  const app = setup(t, {
    routes: {
      [searchUrl('intitle:רכבת')]: rss([article('שביתה הוכרזה בתחנות הרכבת', 'r1', undefined, undefined, 5), article('קו רכבת חדש ייפתח בצפון', 'r2', 'ynet', 'https://www.ynet.co.il', 2)]),
      [searchUrl('intitle:נמל')]: rss([article('הנמל החדש באשדות נחנך', 'n1'), article('נחנך הנמל החדש באשדות', 'n2', 'ynet', 'https://www.ynet.co.il')]),
      [searchUrl('intitle:בנק intitle:ישראל')]: rss([article('בנק ישראל הוריד את הריבית', 'x')]),
      [searchUrl('intitle:גשר intitle:השקמים')]: rss([]),
      [searchUrl('גשר השקמים')]: rss([article('עבודות הכביש בדרום הסתיימו', 'y')]),
      [searchUrl('intitle:כלום')]: rss([]),
      [searchUrl('כלום')]: rss([]),
    },
  });
  const answer = await app.assistant.handle('חדשות על בנק ישראל');
  assert.equal(answer.segments[0].text, 'נמצאה כתבה אחת על "בנק ישראל", מ-גלובס: בנק ישראל הוריד את הריבית');
  assert.equal(answer.topic.items.length, 1);
  assert.equal(await app.textOf('מה חדש על נמל'), 'נמצאו 2 כתבות על "נמל". הסיפור הגדול: הנמל החדש באשדות נחנך. לפי גלובס ו-ynet.');
  assert.equal(await app.textOf('מה חדש על רכבת'), 'נמצאו 2 כתבות על "רכבת". הסיפור החדש ביותר, מ-ynet: קו רכבת חדש ייפתח בצפון');
  const closest = await app.assistant.handle('חדשות על גשר השקמים');
  assert.match(closest.segments[0].text, /אין כותרת עם "גשר השקמים"\. אלה הכתבות הקרובות ביותר/);
  assert.deepEqual([closest.topic.inTitle, closest.topic.items.length], [false, 1]);
  assert.match(await app.textOf('חדשות על כלום'), /לא נמצאו כתבות על "כלום" מהיומיים האחרונים/);
  assert.match(await app.textOf('פתח כתבה 1'), /אין כרגע כתבה/);
  await app.news.refresh();
  await app.assistant.handle('פתח כתבה 1');
  assert.deepEqual(app.calls, [['openUrl', 'https://a.example/1']]);
});

test('הודעה: נמען ברור מוכן לאישור, נמען עמום או חסר חוזר להשלמה', async (t) => {
  const app = setup(t);
  app.contacts.save({ name: 'דנה כהן', phone: '0501234567' });
  const ready = await app.assistant.handle('שלח הודעה לדנה: אני בדרך');
  assert.equal(ready.approval.state, 'awaiting_first');
  assert.match(ready.segments[0].text, /שום דבר לא יקרה בלי שני אישורים/);
  assert.deepEqual((await app.assistant.handle('שלח הודעה לדנה')).compose, { channel: 'whatsapp', to: 'דנה כהן', subject: '', text: '' });
  app.contacts.save({ name: 'דנה לוי', phone: '0521234567' });
  const ambiguous = await app.assistant.handle('שלח הודעה לדנה: היי');
  assert.equal(ambiguous.approval, undefined);
  assert.deepEqual(ambiguous.compose.candidates.map((contact) => contact.name), ['דנה כהן', 'דנה לוי']);
  const unknown = await app.assistant.handle('שלח הודעה ליוסי: היי');
  assert.equal(unknown.approval, undefined);
  assert.equal(unknown.compose.text, 'היי');
  assert.match(await app.textOf('שלח מייל ל-a@b.com: היי'), /המייל עוד לא מחובר/);
});

test('תוכנה שלא מותקנת: נפתח האתר שלה אם יש כזה, ואחרת מוצע חיפוש', async (t) => {
  const app = setup(t, { platform: { openApp: async () => null } });
  assert.match(await app.textOf('פתח וואטסאפ'), /לא מותקנת במחשב, ולכן נפתח האתר/);
  assert.deepEqual(app.calls, [['openUrl', 'https://web.whatsapp.com/']]);
  const missing = await app.assistant.handle('פתח פוטושופ');
  assert.equal(missing.failed, true);
  assert.equal(missing.suggestions[0].command, 'חפש בגוגל פוטושופ');
});

test('בקשות על המסך עצמו חוזרות אליו לביצוע', async (t) => {
  const { assistant } = setup(t);
  assert.equal((await assistant.handle('הפעל את הידיים')).screen, 'handsOn');
  assert.deepEqual(await assistant.handle('הדרכה'), { segments: [], screen: 'handsTutorial' });
});

test('קבצים, מצב המחשב, ובקשה לא מוכרת', async (t) => {
  const app = setup(t);
  writeFileSync(path.join(app.folders.documents, 'חוזה שכירות.pdf'), 'x');
  const files = await app.assistant.handle('חפש קובץ חוזה');
  assert.equal(files.files.items[0].name, 'חוזה שכירות.pdf');
  assert.match(await app.textOf('חפש קובץ שאין'), /לא נמצא קובץ/);
  assert.match(await app.textOf('מה מצב המחשב'), /זיכרון מתוך/);
  const unknown = await app.assistant.handle('כתוב לי שיר על הים');
  assert.equal(unknown.failed, true);
  assert.equal(app.calls.length, 0);
});
