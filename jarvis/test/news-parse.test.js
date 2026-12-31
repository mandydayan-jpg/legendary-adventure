import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanText, decodeBody, parseDate, parseFeed, parseGoogleNewsItem, safeHttpUrl } from '../server/news/parse.js';
import { domainOf, outletId, withoutSiteName } from '../server/news/outlets.js';
import { CATEGORIES, SOURCES } from '../server/news/sources.js';
import { NOW, googleItem, rss, rssItem } from './helpers.js';

test('RSS 2.0: כותרת, קישור, תאריך ותמונה נקראים בדיוק כמו במקור', () => {
  const xml = rss([
    rssItem({
      title: 'רוה"מ: &quot;נמשיך&quot; - <b>עדכון</b>',
      link: 'https://example.co.il/a?x=1&amp;y=2',
      extra: '<description><![CDATA[<img src="https://img.example.co.il/1.jpg?w=1&amp;h=2"/> תיאור&nbsp;קצר]]></description>',
    }),
  ]);
  const [item] = parseFeed(xml, { now: NOW });
  assert.equal(item.title, 'רוה"מ: "נמשיך" - עדכון');
  assert.equal(item.link, 'https://example.co.il/a?x=1&y=2');
  assert.equal(item.summary, 'תיאור קצר');
  assert.deepEqual(item.images, ['https://img.example.co.il/1.jpg?w=1&h=2']);
  assert.equal(item.publishedAt, NOW - 3_600_000);
});

test('כותרת שהיא מספר נשארת טקסט ולא משתנה', () => {
  const [item] = parseFeed(rss(['<item><title>007</title><link>https://example.com/</link></item>']), { now: NOW });
  assert.equal(item.title, '007');
  assert.equal(item.publishedAt, null);
});

test('Atom ו-RDF נתמכים', () => {
  const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title type="html">Chips &amp;amp; AI</title><link rel="self" href="https://e.com/self"/><link rel="alternate" href="https://e.com/1"/><updated>2026-12-31T08:00:00Z</updated><summary>s</summary></entry></feed>`;
  assert.deepEqual(parseFeed(atom, { now: NOW }).map(({ title, link, publishedAt }) => ({ title, link, publishedAt })), [
    { title: 'Chips & AI', link: 'https://e.com/1', publishedAt: Date.parse('2026-12-31T08:00:00Z') },
  ]);
  const rdf = `<rdf:RDF xmlns:rdf="x" xmlns:dc="y"><channel><title>c</title></channel><item><title>T</title><link>https://e.com/2</link><dc:date>2026-12-31T07:00:00Z</dc:date></item></rdf:RDF>`;
  assert.equal(parseFeed(rdf, { now: NOW })[0].publishedAt, Date.parse('2026-12-31T07:00:00Z'));
});

test('פריט בלי כותרת או בלי קישור תקין נזרק, ולא מושלם בניחוש', () => {
  const xml = rss([
    '<item><title></title><link>https://e.com/1</link></item>',
    '<item><title>בלי קישור</title></item>',
    '<item><title>קישור מסוכן</title><link>javascript:alert(1)</link></item>',
    '<item><title>תקין</title><link>https://e.com/2</link></item>',
  ]);
  assert.deepEqual(parseFeed(xml, { now: NOW }).map((item) => item.title), ['תקין']);
});

test('דף HTML שמגיע במקום פיד נדחה', () => {
  assert.throws(() => parseFeed('<html><body>Access denied</body></html>'), /אינה פיד/);
});

test('תאריך עתידי או לא תקין הוא "לא ידוע"', () => {
  assert.equal(parseDate('not a date', NOW), null);
  assert.equal(parseDate(new Date(NOW + 2 * 3_600_000).toUTCString(), NOW), null);
  assert.equal(parseDate('Thu, 31 Dec 2026 11:30:00 +0200', NOW), Date.parse('2026-12-31T09:30:00Z'));
});

test('קידוד windows-1255 מפוענח לעברית תקינה', () => {
  const header = Buffer.from('<?xml version="1.0" encoding="windows-1255"?><t>', 'latin1');
  const shalom = Buffer.from([0xf9, 0xec, 0xe5, 0xed]);
  const body = new Uint8Array(Buffer.concat([header, shalom, Buffer.from('</t>')]));
  assert.match(decodeBody(body), /שלום/);
  assert.match(decodeBody(body, 'text/xml; charset=windows-1255'), /שלום/);
});

test('Google News: שם האתר יורד מהכותרת ורשימת האתרים נשלפת', () => {
  const xml = rss([
    googleItem({
      title: 'כותרת ראשית - עם מקף',
      outlet: 'גלובס',
      outletUrl: 'https://www.globes.co.il',
      link: 'https://news.google.com/rss/articles/1?oc=5',
      related: [
        { title: 'כותרת שנייה', outlet: 'ynet', link: 'https://news.google.com/rss/articles/2' },
        { title: 'כותרת שלישית', outlet: 'וואלה', link: 'https://news.google.com/rss/articles/3' },
      ],
    }),
  ]);
  const item = parseGoogleNewsItem(parseFeed(xml, { now: NOW })[0]);
  assert.equal(item.title, 'כותרת ראשית - עם מקף');
  assert.equal(item.outletName, 'גלובס');
  assert.deepEqual(item.related.map((entry) => [entry.outletName, entry.title]), [
    ['גלובס', 'כותרת ראשית - עם מקף'],
    ['ynet', 'כותרת שנייה'],
    ['וואלה', 'כותרת שלישית'],
  ]);
});

test('אותו אתר מקבל אותו זיהוי מכל מקור', () => {
  assert.equal(outletId({ name: 'וואלה' }), 'walla.co.il');
  assert.equal(outletId({ name: 'x', url: 'https://rss.walla.co.il/feed/1' }), 'walla.co.il');
  assert.equal(outletId({ name: 'BBC', url: 'https://www.bbc.co.uk' }), outletId({ name: 'BBC World', url: 'https://www.bbc.com' }));
  assert.equal(domainOf('https://feeds.example.co.uk/news/rss.xml'), 'example.co.uk');
  assert.equal(domainOf('https://www.theguardian.com/world'), 'theguardian.com');
  assert.equal(domainOf('nope'), null);
});

test('שם האתר יורד מסוף הכותרת, ושאר הכותרת לא משתנה', () => {
  const cases = [
    ['המדדים ירדו - שוק ההון - TheMarker', 'TheMarker', 'המדדים ירדו'],
    ['הגשר נפתח | וואלה חדשות', 'וואלה', 'הגשר נפתח'],
    ['הנפט עלה מאת Investing.com', 'Investing.com', 'הנפט עלה'],
    ['הספר יצא לאור | גיקטיים', 'גיקטיים', 'הספר יצא לאור'],
    ['הגשר נפתח | דיווח', 'וואלה', 'הגשר נפתח | דיווח'],
    ['אז והיום', 'היום', 'אז והיום'],
    ['משחק העונה | היום ב-20:00', 'היום', 'משחק העונה | היום ב-20:00'],
    ['ynet', 'ynet', 'ynet'],
  ];
  for (const [title, outlet, expected] of cases) assert.equal(withoutSiteName(title, outlet), expected);
});

test('לכל מקור כתובת ומזהה משלו, ושני אתרים שהפידים שלהם באותה כתובת נספרים בנפרד', () => {
  assert.equal(new Set(SOURCES.map((source) => source.id)).size, SOURCES.length);
  assert.equal(new Set(SOURCES.map((source) => source.url)).size, SOURCES.length);
  const outletOf = (id) => { const { name, url, site } = SOURCES.find((source) => source.id === id); return outletId({ name, url: site ?? url }); };
  assert.equal(outletOf('wsj-markets'), 'wsj.com');
  assert.equal(outletOf('marketwatch'), 'marketwatch.com');
  assert.equal(outletOf('bbc-world'), 'bbc.com');
  assert.ok(SOURCES.every(({ url, lang, category }) => url.startsWith('https://') && ['he', 'en'].includes(lang) && (category === null || Object.hasOwn(CATEGORIES, category))));
});

test('תמונות: הגדולה קודם, ורק כתובות מאובטחות', () => {
  const medium = 'https://ynet-pic1.yit.co.il/picserver6/crop_images/2026/12/31/a/a_0_0_850_479_0_medium.jpg';
  const xml = rss([
    rssItem({ title: 'א', link: 'https://a.co.il/1', extra: `<description><![CDATA[<img src='${medium}'>]]></description>` }),
    rssItem({ title: 'ב', link: 'https://a.co.il/2', extra: '<image624X383>https://img.test/c.jpg</image624X383><image435X329>https://img.test/f.jpg</image435X329><description><![CDATA[<img src="https://img.test/a.jpg">]]></description>' }),
    rssItem({ title: 'ג', link: 'https://a.co.il/3', extra: '<enclosure url="http://img.test/1.jpg" type="image/jpeg"/>' }),
  ]);
  assert.deepEqual(parseFeed(xml, { now: NOW }).map((item) => item.images), [[medium.replace('medium', 'large'), medium], ['https://img.test/c.jpg', 'https://img.test/f.jpg', 'https://img.test/a.jpg'], []]);
});

test('ניקוי טקסט וקישורים', () => {
  assert.equal(cleanText('5 < 6 &amp; 7 > 3'), '5 < 6 & 7 > 3');
  assert.equal(cleanText('א<script>alert(1)</script>ב'), 'א ב');
  assert.equal(safeHttpUrl('http://e.com', { httpsOnly: true }), null);
  assert.equal(safeHttpUrl('data:text/html,x'), null);
});
