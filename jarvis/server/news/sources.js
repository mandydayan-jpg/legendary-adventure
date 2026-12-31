/**
 * רשימת מקורות החדשות.
 * category: תחום הפיד. specific=true כשהפיד כולו עוסק בתחום הזה בלבד.
 * kind 'google' הוא Google News, שמצרף לכל סיפור כתבות קשורות מאתרים אחרים, ומסדר את הסיפורים לפי חשיבות.
 * prominence: כמה המיקום בפיד הזה מוסיף לגודל הסיפור.
 * site: האתר עצמו, כשהפיד שלו יושב בכתובת אחרת.
 */
export const CATEGORIES = {
  israel: { title: 'ישראל', minOutletsOffset: 0 },
  world: { title: 'עולם', minOutletsOffset: 0 },
  business: { title: 'כלכלה והשקעות', minOutletsOffset: 0 },
  tech: { title: 'טכנולוגיה', minOutletsOffset: -1 },
  science: { title: 'מדע ובריאות', minOutletsOffset: -1 },
  sport: { title: 'ספורט', minOutletsOffset: 0 },
  culture: { title: 'תרבות ובידור', minOutletsOffset: -1 },
};

const EDITIONS = { he: 'hl=he&gl=IL&ceid=IL:he', en: 'hl=en-US&gl=US&ceid=US:en' };
const google = (lang, id, name, path, category, prominence) => ({
  id: `google-${id}`,
  name: `Google News - ${name}`,
  url: `https://news.google.com/rss${path}?${EDITIONS[lang]}`,
  kind: 'google',
  lang,
  category,
  specific: true,
  prominence,
});
const topic = (id, name, code, category) => google('he', id, name, `/headlines/section/topic/${code}`, category, 12);
const topicEn = (id, name, code, category) => google('en', `${id}-en`, `${name} באנגלית`, `/headlines/section/topic/${code}`, category, 12);
const he = (id, name, url, category, specific = false) => ({ id, name, url, kind: 'rss', lang: 'he', category, specific });
const en = (id, name, url, category, site = null) => ({ id, name, url, kind: 'rss', lang: 'en', category, specific: true, site });
const bbc = (id, name, path, category) => en(`bbc-${id}`, `BBC ${name}`, `https://feeds.bbci.co.uk/${path}/rss.xml`, category, 'https://www.bbc.com');
const wsj = (id, name, file, category) => en(`wsj-${id}`, `Wall Street Journal ${name}`, `https://feeds.content.dowjones.io/public/rss/${file}`, category, 'https://www.wsj.com');

export const SOURCES = [
  google('he', 'top', 'ראשי', '', null, 40),
  topic('israel', 'ישראל', 'NATION', 'israel'),
  topic('world', 'עולם', 'WORLD', 'world'),
  topic('business', 'עסקים', 'BUSINESS', 'business'),
  topic('tech', 'טכנולוגיה', 'TECHNOLOGY', 'tech'),
  topic('science', 'מדע', 'SCIENCE', 'science'),
  topic('health', 'בריאות', 'HEALTH', 'science'),
  topic('sport', 'ספורט', 'SPORTS', 'sport'),
  topic('culture', 'בידור', 'ENTERTAINMENT', 'culture'),

  he('ynet', 'ynet', 'https://www.ynet.co.il/Integration/StoryRss2.xml', 'israel'),
  he('ynet-sport', 'ynet ספורט', 'https://www.ynet.co.il/Integration/StoryRss3.xml', 'sport', true),
  he('ynet-economy', 'ynet כלכלה', 'https://www.ynet.co.il/Integration/StoryRss6.xml', 'business', true),
  he('walla', 'וואלה חדשות', 'https://www.walla.co.il/rss/homepagetaste', 'israel'),
  he('walla-world', 'וואלה עולם', 'https://www.walla.co.il/rss/feed/news/world', 'world', true),
  he('mako-israel', 'mako בארץ', 'https://rcs.mako.co.il/rss/news-israel.xml', 'israel', true),
  he('mako-world', 'mako בעולם', 'https://rcs.mako.co.il/rss/news-world.xml', 'world', true),
  he('mako-money', 'mako כלכלה', 'https://rcs.mako.co.il/rss/news-money.xml', 'business', true),
  he('maariv', 'מעריב', 'https://www.maariv.co.il/Rss/RssFeedsMivzakiChadashot', 'israel'),
  he('israelhayom', 'ישראל היום', 'https://www.israelhayom.co.il/rss.xml', 'israel'),
  he('globes', 'גלובס', 'https://www.globes.co.il/webservice/rss/rssfeeder.asmx/FeederNode?iID=2', 'business'),
  he('globes-markets', 'גלובס שוק ההון', 'https://www.globes.co.il/webservice/rss/rssfeeder.asmx/FeederNode?iID=585', 'business', true),
  he('globes-global', 'גלובס שוקי עולם', 'https://www.globes.co.il/webservice/rss/rssfeeder.asmx/FeederNode?iID=1225', 'business', true),
  he('geektime', 'גיקטיים', 'https://www.geektime.co.il/feed/', 'tech', true),

  google('en', 'top-en', 'ראשי באנגלית', '', null, 30),
  topicEn('world', 'עולם', 'WORLD', 'world'),
  topicEn('business', 'עסקים', 'BUSINESS', 'business'),
  topicEn('tech', 'טכנולוגיה', 'TECHNOLOGY', 'tech'),
  topicEn('science', 'מדע', 'SCIENCE', 'science'),
  bbc('world', 'World', 'news/world', 'world'),
  bbc('business', 'Business', 'news/business', 'business'),
  bbc('tech', 'Technology', 'news/technology', 'tech'),
  bbc('science', 'Science', 'news/science_and_environment', 'science'),
  bbc('health', 'Health', 'news/health', 'science'),
  bbc('culture', 'Entertainment & Arts', 'news/entertainment_and_arts', 'culture'),
  bbc('sport', 'Sport', 'sport', 'sport'),
  en('nyt-world', 'New York Times World', 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml', 'world'),
  en('nyt-business', 'New York Times Business', 'https://rss.nytimes.com/services/xml/rss/nyt/Business.xml', 'business'),
  en('nyt-tech', 'New York Times Technology', 'https://rss.nytimes.com/services/xml/rss/nyt/Technology.xml', 'tech'),
  en('nyt-science', 'New York Times Science', 'https://rss.nytimes.com/services/xml/rss/nyt/Science.xml', 'science'),
  wsj('world', 'World', 'RSSWorldNews', 'world'),
  wsj('business', 'Business', 'WSJcomUSBusiness', 'business'),
  wsj('markets', 'Markets', 'RSSMarketsMain', 'business'),
  wsj('tech', 'Technology', 'RSSWSJD', 'tech'),
  en('aljazeera', 'Al Jazeera', 'https://www.aljazeera.com/xml/rss/all.xml', 'world'),
  en('marketwatch', 'MarketWatch', 'https://feeds.content.dowjones.io/public/rss/mw_topstories', 'business', 'https://www.marketwatch.com'),
  en('techcrunch', 'TechCrunch', 'https://techcrunch.com/feed/', 'tech'),
];

/** חיפוש חדשות על נושא. עם inTitle, רק כתבות שכל מילות הנושא מופיעות בכותרת שלהן. */
export function searchSource(query, { inTitle }) {
  const words = query.match(/[\p{L}\p{N}]+(?:[^\p{L}\p{N}\s]+[\p{L}\p{N}]+)*/gu) ?? [];
  const terms = inTitle && words.length ? words.map((word) => `intitle:${word}`).join(' ') : query;
  const params = new URLSearchParams({ q: `${terms} when:2d`, hl: 'he', gl: 'IL', ceid: 'IL:he' });
  return { id: 'search', kind: 'google', lang: 'he', category: null, specific: false, prominence: 0, url: `https://news.google.com/rss/search?${params}` };
}
