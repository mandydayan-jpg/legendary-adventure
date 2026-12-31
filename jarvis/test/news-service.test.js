import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildStories, tokenize } from '../server/news/cluster.js';
import { NewsService, shorten } from '../server/news/service.js';
import { NOW, fakeFetch, googleItem, rss, rssItem, searchUrl } from './helpers.js';

let counter = 0;
const mention = (outlet, title, extra = {}) => ({
  outlet,
  outletName: outlet,
  title,
  link: `https://${outlet}.co.il/${(counter += 1)}`,
  summary: '',
  images: [],
  publishedAt: NOW - 3_600_000,
  category: 'israel',
  specific: false,
  lang: 'he',
  prominence: 0,
  feed: outlet,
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

/** כתבה קשורה ב-Google News: מגיעה בלי שעה משלה. */
const related = (outlet, title, extra = {}) => mention(outlet, title, { group: 'google#0', viaAggregator: true, publishedAt: null, groupPublishedAt: NOW - 3_600_000, ...extra });

test('כתבה לא קשורה ש-Google News צירף לסיפור לא נספרת, והשעה שלה לא מומצאת', () => {
  const [strike, recipes] = buildStories(
    [
      mention('a', 'שביתה בנמל אורנים: מאות אוניות ממתינות', { group: 'google#0', viaAggregator: true }),
      related('b', 'נמל אורנים מושבת, המשא ומתן נמשך'),
      related('c', 'השביתה באורנים: היצואנים דורשים פיצוי'),
      related('d', 'חמישה מתכונים לסוף השבוע'),
    ],
    { now: NOW },
  );
  assert.deepEqual(outletsOf(strike), ['a', 'b', 'c']);
  assert.equal(strike.publishedAt, NOW - 3_600_000);
  assert.deepEqual([outletsOf(recipes), recipes.publishedAt], [['d'], null]);
});

test('השעה שליד הכותרת היא של הכותרת עצמה, גם כשהכותרת המרכזית הגיעה בלי שעה', () => {
  const central = related('b', 'נמל אורנים מושבת: שביתה פתאומית של עובדי הרציפים');
  const closest = mention('a', 'שביתה פתאומית של עובדי הרציפים', { publishedAt: NOW - 5 * 3_600_000 });
  const latest = mention('c', 'נמל אורנים מושבת הבוקר', { publishedAt: NOW - 600_000 });
  const build = (first) => buildStories([first, latest, closest], { now: NOW });
  const [story, ...others] = build(central);
  assert.deepEqual([outletsOf(story), others], [['a', 'b', 'c'], []]);
  assert.deepEqual([story.title, story.link, story.outlets[0].id, story.publishedAt], [closest.title, closest.link, 'a', NOW - 5 * 3_600_000]);
  assert.equal(story.unchecked.link, central.link);
  // אחרי שהשעה של הכותרת המרכזית נמצאה, היא זו שמוצגת. אם לא נמצאה, אין טעם לבדוק אותה שוב.
  const [found] = build({ ...central, publishedAt: NOW - 7_200_000, timeChecked: true });
  assert.deepEqual([found.title, found.publishedAt, found.unchecked], [central.title, NOW - 7_200_000, null]);
  const [lost] = build({ ...central, timeChecked: true });
  assert.deepEqual([lost.title, lost.unchecked], [closest.title, null]);
});

test('כתבה שהגיעה גם מהאתר עצמו עם שעה ישנה היא כתבה ישנה, גם אם Google News צירף אותה לסיפור חדש', () => {
  const title = 'הגשר בכביש השקמים נפתח';
  assert.deepEqual(buildStories([related('a', title), mention('a', title, { publishedAt: NOW - 3 * 86_400_000 })], { now: NOW }), []);
});

test('כתבה קשורה לסיפור ישן נחשבת ישנה, גם בלי שעה משלה', () => {
  assert.deepEqual(buildStories([related('a', 'הגשר בכביש השקמים נפתח', { groupPublishedAt: NOW - 3 * 86_400_000 })], { now: NOW }), []);
});

test('אירועים שונים לא נספרים יחד רק כי כותרת שלישית דומה לשניהם', () => {
  const [factory, airline] = buildStories(
    [
      mention('a', 'שריפה פרצה במפעל הצעצועים באורנים'),
      mention('b', 'מפעל הצעצועים באורנים ייסגר אחרי השריפה'),
      mention('c', 'מפעל הצעצועים ייסגר, מאות עובדים יפוטרו'),
      mention('d', 'מאות עובדים יפוטרו מחברת התעופה הלאומית'),
      mention('e', 'חברת התעופה הלאומית רוכשת עשרה מטוסים'),
    ],
    { now: NOW },
  );
  assert.equal(factory.title, 'מפעל הצעצועים באורנים ייסגר אחרי השריפה');
  assert.deepEqual(outletsOf(factory), ['a', 'b', 'c']);
  assert.deepEqual(outletsOf(airline), ['d', 'e']);
});

test('קיצורים ודרכי כתיבה שונות של אותו שם מתחברים', () => {
  assert.deepEqual(tokenize('הרמזורים בת"א הוחלפו'), tokenize('הרמזורים בתל אביב הוחלפו'));
  assert.deepEqual(tokenize('מטוס F-35 נחת'), tokenize('מטוס F35 נחת'));
});

test('באנגלית נדרש דמיון גבוה יותר, כי ביטויים שגרתיים חוזרים בכתבות שונות', () => {
  const en = { lang: 'en' };
  const count = (...titles) => buildStories(titles.map((title, i) => mention(`site${i}`, title, en)), { now: NOW }).map((story) => story.outlets.length);
  assert.deepEqual(count('Oakville bridge reopens after two years of repairs', 'Bridge in Oakville reopens after repairs'), [2]);
  assert.deepEqual(count('Weight loss drugs keep factories in Oakville humming', 'Weight loss drugs could slow ageing, scientists say'), [1, 1]);
  assert.deepEqual(count('Garden Life', 'Garden ideas that will change your life'), [1, 1]);
});

test('התחום נקבע לפי מספר הפידים ששייכו אליו את הסיפור, ולא לפי מספר הכתבות', () => {
  const report = (outlet, title, feed, category, specific = true) => mention(outlet, title, { feed, category, specific });
  const [match] = buildStories(
    [
      report('a', 'נבחרת הכדורעף זכתה בגביע הזהב', 'news', 'israel'),
      report('b', 'גביע הזהב לנבחרת הכדורעף', 'news', 'israel'),
      report('c', 'נבחרת הכדורעף עם גביע הזהב', 'sport-1', 'sport'),
      report('d', 'גביע הזהב בידי נבחרת הכדורעף', 'sport-2', 'sport'),
    ],
    { now: NOW },
  );
  assert.deepEqual([match.outlets.length, match.category], [4, 'sport']);
  const [chip] = buildStories(
    [
      report('a', 'שבב חדש של צפון לבן חוסך חשמל', 'business-1', 'business'),
      report('b', 'צפון לבן חשפה שבב שחוסך חשמל', 'business-1', 'business'),
      report('c', 'השבב של צפון לבן חוסך חשמל', 'tech', 'tech'),
    ],
    { now: NOW },
  );
  assert.equal(chip.category, 'tech');
});

test('סיפור שמוביל ב-Google News קודם לסיפור צדדי עם יותר אתרים, וסיפור חדש קודם לישן', () => {
  const reports = (title, outlets, extra) => outlets.map((outlet) => mention(outlet, title, extra));
  const order = (...groups) => buildStories(groups.flat(), { now: NOW }).map((story) => story.title);
  const main = 'הממשלה אישרה את תוכנית הרכבת';
  const gossip = 'הזמר המפורסם התחתן בחשאי';
  assert.deepEqual(order(reports(gossip, ['a', 'b', 'c', 'd', 'e'], {}), reports(main, ['a', 'b', 'c'], { prominence: 38 })), [main, gossip]);
  assert.deepEqual(order(reports(gossip, ['a', 'b', 'c'], { publishedAt: NOW - 10 * 3_600_000 }), reports(main, ['a', 'b', 'c'], {})), [main, gossip]);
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
const isSearch = (url) => url.startsWith('https://news.google.com/rss/search?');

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

test('בכל תחום יש סיפורים גם מעבר לאלה שכבר מופיעים למעלה', async () => {
  const words = ['גשר', 'נמל', 'פארק', 'מוזיאון', 'מגדל', 'רכבת', 'ספרייה', 'אצטדיון', 'מפעל', 'תיאטרון', 'שוק'];
  const places = ['קורליה', 'אורנים', 'שקמים', 'ברושים', 'הדסים', 'כלנית', 'חרצית', 'סביון', 'נרקיס', 'רקפת', 'איריס'];
  const feed = (site) => rss(words.map((word, i) => rssItem({ title: `${word} ${places[i]} ייפתח בחודש הבא`, link: `https://${site}.co.il/${i}` })));
  const sites = ['maariv', 'globes', 'walla'];
  const fetchImpl = fakeFetch(Object.fromEntries(sites.map((site) => [`https://${site}.co.il/rss`, feed(site)])));
  const { top, categories } = await new NewsService({ settings: settingsWith(), fetchImpl, now: () => NOW, sources: sites.map((site) => source(site)) }).refresh();
  assert.deepEqual([top.length, categories.israel.length], [5, 9]);
  assert.equal(categories.israel.filter((story) => !top.some(({ id }) => id === story.id)).length, 4);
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
  const fetchImpl = async (url) => {
    if (!online) throw Object.assign(new Error('offline'), { code: 'EAI_AGAIN' });
    return new Response(isSearch(url) ? rss([]) : bigStoryFeed());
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

test('עומס רגעי באתר: עוד ניסיון אחד, ואם גם הוא נכשל נשארות הכתבות מהבדיקה הקודמת', async () => {
  let clock = NOW;
  let failures = 1;
  const calls = [];
  const fetchImpl = async (url) => {
    if (isSearch(url)) return new Response(rss([]));
    calls.push(url);
    if (url.includes('google') && failures > 0) {
      failures -= 1;
      return new Response('', { status: 429 });
    }
    return new Response(url.includes('google') ? bigStoryFeed() : rss([]));
  };
  const news = new NewsService({ settings: settingsWith(), fetchImpl, now: () => clock, sources: [source('google', 'google'), source('ynet')] });
  const state = () => news.getSources().map(({ status, shownFrom }) => [status, shownFrom]);

  assert.deepEqual([(await news.refresh()).top.length, calls.length], [1, 3]);
  assert.deepEqual(state(), [['ok', null], ['empty', null]]);

  failures = Infinity;
  clock += 2 * 3_600_000;
  const kept = await news.refresh();
  assert.deepEqual([kept.top.length, kept.sourcesOk, kept.updatedAt], [1, 1, clock]);
  assert.deepEqual(state(), [['error', NOW], ['empty', null]]);
  assert.equal(calls.length, 6);

  clock += 2 * 3_600_000;
  assert.equal((await news.refresh()).top.length, 0);
  assert.deepEqual(state(), [['error', null], ['empty', null]]);
});

test('כתבה שהגיעה בלי שעה מוצגת רק אחרי שהשעה שלה נמצאה, וכתבה ישנה לא מוצגת', async () => {
  // הכתבה הראשית בכל קבוצה היא של אתר שתורגם במכונה. היא לא נספרת, ונשארות רק כתבות בלי שעה.
  const group = (id, ...titles) => googleItem({
    title: `${titles[0]} מתורגם`,
    outlet: 'Vietnam.vn',
    outletUrl: 'https://vietnam.vn',
    link: `https://news.google.com/rss/articles/${id}`,
    related: titles.map((title, i) => ({ title, outlet: ['גלובס', 'ynet'][i], link: `https://news.google.com/rss/articles/${id}${i}` })),
  });
  const FRESH = ['אצטדיון הדולפינים באורנים נחנך', 'נחנך אצטדיון הדולפינים באורנים'];
  const OLD = ['מגדל הזכוכית בקורליה קרס', 'קרס מגדל הזכוכית בקורליה'];
  const LOST = ['פסטיבל הבלונים בשקמים נפתח', 'נפתח פסטיבל הבלונים בשקמים'];
  const answer = (titles, hours) => titles.map((title, i) => googleItem({ title, outlet: ['גלובס', 'ynet'][i], outletUrl: ['https://www.globes.co.il', 'https://www.ynet.co.il'][i], link: `https://news.google.com/found/${i}`, date: new Date(NOW - hours * 3_600_000).toUTCString() }));
  const found = new Map([...FRESH.map((title) => [title, answer(FRESH, 7)]), ...OLD.map((title) => [title, answer(OLD, 100)])]);
  let searches = [];
  let blocked = true;
  const fetchImpl = async (url) => {
    if (!isSearch(url)) return new Response(rss([group('1', ...FRESH), group('2', ...OLD), group('3', ...LOST)]));
    const title = /^"(.+)" when:7d$/.exec(new URL(url).searchParams.get('q'))[1];
    searches.push(title);
    return blocked ? new Response('', { status: 429 }) : new Response(rss(found.get(title) ?? []));
  };
  const news = new NewsService({ settings: settingsWith({ minOutlets: 2 }), fetchImpl, now: () => NOW, sources: [source('google', 'google')] });

  assert.deepEqual((await news.refresh()).top, [], 'כשאי אפשר לבדוק את השעה, הסיפור לא מוצג');
  assert.equal(searches.length, 1, 'אחרי תשובה של עומס לא ממשיכים לשאול');

  blocked = false;
  searches = [];
  const [story, ...others] = (await news.refresh()).top;
  assert.deepEqual([FRESH.includes(story.title), story.publishedAt, story.outlets.length, others], [true, NOW - 7 * 3_600_000, 2, []]);
  // כתבה אחת מהסיפור החדש, אחת מהישן כי בלעדיה הוא כבר לא גדול, ושתיים מהסיפור שהשעה שלו לא נמצאה.
  assert.deepEqual([FRESH, OLD, LOST].map((titles) => searches.filter((title) => titles.includes(title)).length), [1, 1, 2]);
  assert.equal(new Set(searches).size, searches.length);

  searches = [];
  assert.equal((await news.refresh()).top[0].title, story.title);
  assert.deepEqual(searches, [], 'כתבה שנבדקה לא נבדקת שוב');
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

test('שמות אתרים: שם אחד לכל אתר, בלי שם האתר בכותרת ובלי אתרים שתורגמו במכונה', async () => {
  const item = googleItem({
    title: 'מוזיאון השעונים באורנים נפתח | היום',
    outlet: 'היום',
    outletUrl: 'https://www.israelhayom.co.il',
    link: 'https://news.google.com/rss/articles/1',
    related: [
      { title: 'נפתח מוזיאון השעונים באורנים - תרבות - TheMarker', outlet: 'TheMarker', link: 'https://news.google.com/rss/articles/2' },
      { title: 'מוזיאון השעונים באורנים נפתח לקהל', outlet: 'Ynet', link: 'https://news.google.com/rss/articles/3' },
      { title: 'מוזיאון השעונים באורנים נפתח היום', outlet: 'Vietnam.vn', link: 'https://news.google.com/rss/articles/4' },
      { title: 'מוזיאון השעונים באורנים נפתח', outlet: '懂球帝', link: 'https://news.google.com/rss/articles/5' },
    ],
  });
  const news = new NewsService({ settings: settingsWith(), fetchImpl: fakeFetch({ 'https://google.co.il/rss': rss([item]) }), now: () => NOW, sources: [source('google', 'google', { prominence: 12 })] });
  const [story] = (await news.refresh()).top;
  assert.deepEqual(story.outlets.map(({ name, title }) => [name, title]).sort(), [
    ['TheMarker', 'נפתח מוזיאון השעונים באורנים'],
    ['ynet', 'מוזיאון השעונים באורנים נפתח לקהל'],
    ['ישראל היום', 'מוזיאון השעונים באורנים נפתח'],
  ]);
});

test('לכל אתר פנייה אחת בכל רגע, ואתר שלא הגיב לא מעכב את האחרים', async () => {
  const running = new Map();
  const asked = [];
  const fetchImpl = async (url) => {
    const { host, pathname } = new URL(url);
    asked.push(`${host}${pathname}`);
    running.set(host, (running.get(host) ?? 0) + 1);
    assert.equal(running.get(host), 1, `שתי פניות יחד אל ${host}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
    running.set(host, 0);
    if (host === 'slow.example') throw new DOMException('timeout', 'TimeoutError');
    return new Response(rss([rssItem({ title: 'כותרת', link: `https://${host}/1` })]));
  };
  const sources = ['a.example/1', 'slow.example/1', 'a.example/2', 'slow.example/2', 'b.example/1'].map((address) => source(address, 'rss', { url: `https://${address}` }));
  const news = new NewsService({ settings: settingsWith(), fetchImpl, sources, now: () => NOW });
  const snapshot = await news.refresh();
  assert.equal(snapshot.sourcesOk, 3);
  assert.deepEqual(asked.sort(), ['a.example/1', 'a.example/2', 'b.example/1', 'slow.example/1']);
  assert.deepEqual(news.getSources().filter((entry) => entry.status === 'error').map((entry) => [entry.id, entry.error]), [['slow.example/1', 'לא התקבלה תשובה בזמן'], ['slow.example/2', 'לא התקבלה תשובה בזמן']]);
});

test('חיפוש נושא: הסיפורים הגדולים קודם, בלי עמודי אינדקס, ואם אין כותרת מתאימה זה נאמר', async () => {
  const at = (hours) => new Date(NOW - hours * 3_600_000).toUTCString();
  const article = (title, hours, outlet = 'גלובס', outletUrl = 'https://www.globes.co.il') => googleItem({ title, outlet, outletUrl, link: `https://news.google.com/${hours}`, date: at(hours) });
  const fetchImpl = fakeFetch({
    [searchUrl('intitle:אורן intitle:אנרגיה')]: rss([
      article('אורן אנרגיה פרסמה דוחות', 9),
      article('אורן אנרגיה - כל הכתבות והמידע הקשורים לאורן אנרגיה - עמוד 12', 1),
      article('אורן אנרגיה מגייסת עובדים', 2, 'Vietnam.vn', 'https://vietnam.vn'),
      article('אורן אנרגיה תקים תחנה סולארית', 3),
      article('מנכ"ל אורן אנרגיה התפטר במפתיע', 30, 'ynet', 'https://www.ynet.co.il'),
      article('התפטר במפתיע: מנכ"ל אורן אנרגיה עוזב', 28, 'וואלה', 'https://www.walla.co.il'),
    ]),
    [searchUrl('intitle:רכבת')]: rss(Array.from({ length: 20 }, (_, i) => article(`רכבת ${String.fromCharCode(0x5d0 + i).repeat(4)}`, i + 1))),
    [searchUrl('intitle:נמל intitle:קורליה')]: rss([]),
    [searchUrl('נמל קורליה')]: rss([article('הסכם הסחר נחתם', 8), article('אוניות ממתינות בים', 2)]),
  });
  const news = new NewsService({ settings: settingsWith(), fetchImpl, now: () => NOW });
  const found = await news.search('אורן אנרגיה');
  assert.deepEqual([found.inTitle, found.total, found.hidden], [true, 4, 0]);
  assert.deepEqual(found.items.map((item) => [item.title, item.outlets.length]), [['מנכ"ל אורן אנרגיה התפטר במפתיע', 2], ['אורן אנרגיה תקים תחנה סולארית', 1], ['אורן אנרגיה פרסמה דוחות', 1]]);
  assert.deepEqual(found.items[1], { title: 'אורן אנרגיה תקים תחנה סולארית', link: 'https://news.google.com/3', outlets: [{ name: 'גלובס' }], publishedAt: NOW - 3 * 3_600_000 });
  const many = await news.search('רכבת');
  assert.deepEqual([many.total, many.items.length, many.hidden], [20, 12, 8]);
  assert.equal(many.items[0].publishedAt, NOW - 3_600_000);
  const closest = await news.search('נמל קורליה');
  assert.equal(closest.inTitle, false);
  assert.deepEqual(closest.items.map((item) => [item.title, item.outlets[0].name]), [['הסכם הסחר נחתם', 'גלובס'], ['אוניות ממתינות בים', 'גלובס']]);
});

test('חיפוש באתר עמוס מנסה שוב פעם אחת, וסירוב לא חוזר', async () => {
  const search = (...statuses) => {
    const fetchImpl = fakeFetch({ [searchUrl('intitle:רכבת')]: () => new Response(rss([googleItem({ title: 'רכבת חדשה יצאה לדרך', outlet: 'ynet', outletUrl: 'https://www.ynet.co.il', link: 'https://news.google.com/1' })]), { status: statuses.shift() }) });
    return new NewsService({ settings: settingsWith(), fetchImpl, now: () => NOW }).search('רכבת').then(({ total }) => [total, fetchImpl.calls.length], ({ message }) => [message, fetchImpl.calls.length]);
  };
  assert.deepEqual(await Promise.all([search(503, 200), search(503, 503, 200), search(403, 200)]), [[1, 2], ['האתר החזיר שגיאה 503', 2], ['האתר החזיר שגיאה 403', 1]]);
});

test('קיצור טקסט לא חותך מילה באמצע ומסומן בשלוש נקודות', () => {
  assert.equal(shorten('קצר'), 'קצר');
  const result = shorten('מילה '.repeat(100).trim(), 52);
  assert.ok(result.endsWith('מילה…'));
  assert.ok(result.length <= 53);
});
