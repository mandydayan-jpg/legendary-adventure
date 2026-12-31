/**
 * רשימת מקורות החדשות.
 * category: תחום הפיד. specific=true כשהפיד כולו עוסק בתחום הזה בלבד.
 * kind 'google' הוא Google News, שמצרף לכל סיפור את רשימת האתרים שמדווחים עליו.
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

const google = (id, name, path, category) => ({
  id: `google-${id}`,
  name: `Google News - ${name}`,
  url: `https://news.google.com/rss${path}?hl=he&gl=IL&ceid=IL:he`,
  kind: 'google',
  lang: 'he',
  category,
  specific: true,
});
const topic = (id, name, code, category) => google(id, name, `/headlines/section/topic/${code}`, category);
const he = (id, name, url, category, specific = false) => ({ id, name, url, kind: 'rss', lang: 'he', category, specific });
const en = (id, name, url, category, specific = true) => ({ id, name, url, kind: 'rss', lang: 'en', category, specific });

export const SOURCES = [
  google('top', 'ראשי', '', null),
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
  he('walla', 'וואלה חדשות', 'https://rss.walla.co.il/feed/1?type=main', 'israel'),
  he('walla-world', 'וואלה עולם', 'https://rss.walla.co.il/feed/2', 'world', true),
  he('mako-israel', 'mako בארץ', 'https://rcs.mako.co.il/rss/news-israel.xml', 'israel'),
  he('mako-world', 'mako בעולם', 'https://rcs.mako.co.il/rss/news-world.xml', 'world', true),
  he('mako-money', 'mako כלכלה', 'https://rcs.mako.co.il/rss/news-money.xml', 'business', true),
  he('maariv', 'מעריב', 'https://www.maariv.co.il/Rss/RssFeedsMivzakiChadashot', 'israel'),
  he('israelhayom', 'ישראל היום', 'https://www.israelhayom.co.il/rss.xml', 'israel'),
  he('globes', 'גלובס', 'https://www.globes.co.il/webservice/rss/rssfeeder.asmx/FeederNode?iID=2', 'business'),
  he('globes-markets', 'גלובס שוק ההון', 'https://www.globes.co.il/webservice/rss/rssfeeder.asmx/FeederNode?iID=585', 'business', true),
  he('globes-global', 'גלובס שוקי עולם', 'https://www.globes.co.il/webservice/rss/rssfeeder.asmx/FeederNode?iID=1225', 'business', true),
  he('calcalist', 'כלכליסט', 'https://www.calcalist.co.il/GeneralRSS/0,16335,L-8,00.xml', 'business'),
  he('geektime', 'גיקטיים', 'https://www.geektime.co.il/feed/', 'tech', true),

  en('bbc-world', 'BBC World', 'https://feeds.bbci.co.uk/news/world/rss.xml', 'world'),
  en('bbc-business', 'BBC Business', 'https://feeds.bbci.co.uk/news/business/rss.xml', 'business'),
  en('bbc-tech', 'BBC Technology', 'https://feeds.bbci.co.uk/news/technology/rss.xml', 'tech'),
  en('bbc-science', 'BBC Science', 'https://feeds.bbci.co.uk/news/science_and_environment/rss.xml', 'science'),
  en('bbc-sport', 'BBC Sport', 'https://feeds.bbci.co.uk/sport/rss.xml', 'sport'),
  en('guardian-world', 'The Guardian World', 'https://www.theguardian.com/world/rss', 'world'),
  en('guardian-business', 'The Guardian Business', 'https://www.theguardian.com/uk/business/rss', 'business'),
  en('nyt-world', 'New York Times World', 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml', 'world'),
  en('nyt-business', 'New York Times Business', 'https://rss.nytimes.com/services/xml/rss/nyt/Business.xml', 'business'),
  en('aljazeera', 'Al Jazeera', 'https://www.aljazeera.com/xml/rss/all.xml', 'world'),
  en('cnbc', 'CNBC', 'https://www.cnbc.com/id/100003114/device/rss/rss.html', 'business'),
  en('marketwatch', 'MarketWatch', 'https://feeds.content.dowjones.io/public/rss/mw_topstories', 'business'),
  en('techcrunch', 'TechCrunch', 'https://techcrunch.com/feed/', 'tech'),
  en('theverge', 'The Verge', 'https://www.theverge.com/rss/index.xml', 'tech'),
];

/** חיפוש חדשות על נושא מסוים, למשל חברה מרשימת המניות. */
export function searchSource(query) {
  const params = new URLSearchParams({ q: `${query} when:2d`, hl: 'he', gl: 'IL', ceid: 'IL:he' });
  return {
    id: `search:${query}`,
    name: `Google News - ${query}`,
    url: `https://news.google.com/rss/search?${params}`,
    kind: 'google',
    lang: 'he',
    category: 'business',
    specific: true,
  };
}
