import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildStories } from '../server/news/cluster.js';
import { NewsService, shorten } from '../server/news/service.js';
import { NOW, fakeFetch, googleItem, rss, rssItem } from './helpers.js';

let counter = 0;
const mention = (outlet, title, extra = {}) => ({
  outlet,
  outletName: outlet,
  title,
  link: `https://${outlet}.co.il/${(counter += 1)}`,
  summary: '',
  image: null,
  publishedAt: NOW - 3_600_000,
  category: 'israel',
  specific: false,
  lang: 'he',
  position: 3,
  viaAggregator: false,
  group: null,
  ...extra,
});
const outletsOf = (story) => story.outlets.map((outlet) => outlet.id).sort();

test('כותרות שונות על אותו אירוע הופכות לסיפור אחד עם ספירת אתרים נכונה', () => {
  const [story] = buildStories(
    [
      mention('a', 'רעידת אדמה בעוצמה 6.2 הורגשה בטורקיה'),
      mention('b', 'טורקיה: הרוגים ברעידת אדמה חזקה', { category: 'world', specific: true }),
      mention('c', 'רעידת האדמה בטורקיה: כוחות חילוץ יצאו לדרך'),
      mention('a', 'טורקיה אחרי רעידת האדמה: תמונות מהשטח'),
    ],
    { now: NOW },
  );
  assert.deepEqual(outletsOf(story), ['a', 'b', 'c']);
  assert.equal(story.category, 'world');
});

test('אירועים שונים עם מילים דומות לא מתחברים', () => {
  const stories = buildStories(
    [
      mention('a', 'הפועל תל אביב החתימה חלוץ חדש'),
      mention('b', 'מכבי תל אביב גברה על הפועל ירושלים בדרבי'),
      mention('c', 'שר הביטחון ביקר בגבול הצפון'),
      mention('d', 'שר החינוך ביקר בבית ספר בדימונה'),
    ],
    { now: NOW },
  );
  assert.equal(stories.length, 4);
});

test('אותה כותרת מאותו אתר בשני פידים נספרת כמקור אחד', () => {
  const stories = buildStories(
    [mention('a', 'בנק ישראל הוריד את הריבית'), mention('a', 'בנק ישראל הוריד את הריבית', { category: 'business', specific: true })],
    { now: NOW },
  );
  assert.equal(stories.length, 1);
  assert.equal(stories[0].outlets.length, 1);
  assert.equal(stories[0].category, 'business');
});

test('עברית ואנגלית לא מתערבבות וידיעות ישנות לא נכנסות', () => {
  const stories = buildStories(
    [
      mention('a', 'Google AI launch in Israel'),
      mention('b', 'Google AI launch in Israel', { lang: 'en' }),
      mention('c', 'ידיעה ישנה מאוד מלפני שבוע', { publishedAt: NOW - 7 * 86_400_000 }),
    ],
    { now: NOW },
  );
  assert.deepEqual(stories.map((story) => story.outlets.length), [1, 1]);
});

test('הכותרת המוצגת היא תמיד כותרת אמיתית של אחד האתרים', () => {
  const input = [
    mention('a', 'הכנסת אישרה את תקציב המדינה בקריאה שלישית'),
    mention('b', 'תקציב המדינה אושר בכנסת בקריאה שלישית'),
    mention('c', 'הכנסת אישרה סופית: תקציב המדינה עבר בקריאה שלישית'),
  ];
  const [story] = buildStories(input, { now: NOW });
  assert.equal(story.outlets.length, 3);
  assert.ok(input.some((item) => item.title === story.title && item.link === story.link));
});

const settingsWith = (news = {}) => ({ get: () => ({ news: { minOutlets: 3, english: false, disabledSources: [], ...news } }) });
const source = (id, kind = 'rss', extra = {}) => ({ id, name: id, url: `https://${id}.co.il/rss`, kind, lang: 'he', category: 'israel', specific: false, ...extra });
const BIG = 'בנק ישראל הוריד את הריבית במשק ברבע אחוז';

function bigStoryFeed() {
  return rss([
    googleItem({
      title: BIG,
      outlet: 'גלובס',
      outletUrl: 'https://www.globes.co.il',
      link: 'https://news.google.com/rss/articles/1',
      related: [
        { title: 'הריבית ירדה: ההחלטה של הנגיד', outlet: 'ynet', link: 'https://news.google.com/rss/articles/2' },
        { title: 'מה המשמעות של הורדת הריבית?', outlet: 'וואלה', link: 'https://news.google.com/rss/articles/3' },
      ],
    }),
  ]);
}

test('רק סיפורים גדולים מוצגים, וידיעה של אתר בודד נשארת בחוץ', async () => {
  const fetchImpl = fakeFetch({
    'https://google.co.il/rss': bigStoryFeed(),
    'https://maariv.co.il/rss': rss([
      rssItem({ title: 'בנק ישראל הוריד את הריבית במשק', link: 'https://maariv.co.il/1', extra: '<description>תיאור מלא</description>' }),
      rssItem({ title: 'חתול טיפס על עץ ברחובות', link: 'https://maariv.co.il/2' }),
    ]),
  });
  const news = new NewsService({ settings: settingsWith(), fetchImpl, now: () => NOW, sources: [source('google', 'google', { category: 'business', specific: true }), source('maariv')] });
  const snapshot = await news.refresh();
  assert.equal(snapshot.top.length, 1);
  assert.deepEqual(outletsOf(snapshot.top[0]), ['globes.co.il', 'maariv.co.il', 'walla.co.il', 'ynet.co.il']);
  assert.equal(snapshot.categories.business[0].id, snapshot.top[0].id);
  assert.deepEqual(snapshot.categories.israel, []);
  assert.doesNotMatch(JSON.stringify(snapshot), /חתול/);
});

test('מקור שנפל מדווח כתקול ולא מפיל את השאר', async () => {
  const fetchImpl = fakeFetch({ 'https://google.co.il/rss': bigStoryFeed(), 'https://bad.co.il/rss': '<html>blocked</html>', 'https://down.co.il/rss': Object.assign(new Error('x'), { code: 'ENOTFOUND' }) });
  const news = new NewsService({ settings: settingsWith(), fetchImpl, now: () => NOW, sources: [source('google', 'google'), source('bad'), source('down'), source('missing')] });
  const snapshot = await news.refresh();
  assert.equal(snapshot.top.length, 1);
  assert.deepEqual([snapshot.sourcesOk, snapshot.sourcesTotal], [1, 4]);
  const health = Object.fromEntries(news.getSources().map((entry) => [entry.id, entry.status]));
  assert.deepEqual(health, { google: 'ok', bad: 'error', down: 'error', missing: 'error' });
});

test('כשאין אינטרנט נשארת התמונה הקודמת עם השעה המקורית שלה', async () => {
  let online = true;
  let clock = NOW;
  const fetchImpl = async () => {
    if (!online) throw Object.assign(new Error('offline'), { code: 'EAI_AGAIN' });
    return new Response(bigStoryFeed());
  };
  const news = new NewsService({ settings: settingsWith(), fetchImpl, now: () => clock, sources: [source('google', 'google')] });
  await news.refresh();
  online = false;
  clock += 3_600_000;
  const snapshot = await news.refresh();
  assert.equal(snapshot.updatedAt, NOW);
  assert.equal(snapshot.sourcesOk, 0);
  assert.equal(snapshot.top.length, 1);
});

test('מקור כבוי ומקורות באנגלית לא נקראים אלא אם הופעלו', async () => {
  const sources = [source('one'), source('two'), source('eng', 'rss', { lang: 'en' })];
  const fetchImpl = fakeFetch({});
  await new NewsService({ settings: settingsWith({ disabledSources: ['two'] }), fetchImpl, sources, now: () => NOW }).refresh();
  assert.deepEqual(fetchImpl.calls.map((call) => call.url), ['https://one.co.il/rss']);
  const withEnglish = fakeFetch({});
  await new NewsService({ settings: settingsWith({ english: true }), fetchImpl: withEnglish, sources, now: () => NOW }).refresh();
  assert.equal(withEnglish.calls.length, 3);
});

test('קיצור טקסט לא חותך מילה באמצע ומסומן בשלוש נקודות', () => {
  assert.equal(shorten('קצר'), 'קצר');
  const result = shorten('מילה '.repeat(100).trim(), 52);
  assert.ok(result.endsWith('מילה…'));
  assert.ok(result.length <= 53);
});
