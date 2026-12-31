/**
 * נתוני בדיקה בלבד. כל הידיעות, החברות והמקומות כאן מומצאים, והקובץ לא נטען על ידי המערכת עצמה.
 */
import { SOURCES } from '../../server/news/sources.js';
import { OVERVIEW } from '../../server/markets/service.js';
import { chart, googleItem, rss, rssItem } from '../helpers.js';

const SITES = {
  ynet: ['ynet', 'https://www.ynet.co.il'], walla: ['וואלה', 'https://news.walla.co.il'], mako: ['mako', 'https://www.mako.co.il'],
  maariv: ['מעריב', 'https://www.maariv.co.il'], hayom: ['ישראל היום', 'https://www.israelhayom.co.il'], globes: ['גלובס', 'https://www.globes.co.il'],
  calcalist: ['כלכליסט', 'https://www.calcalist.co.il'], geektime: ['גיקטיים', 'https://www.geektime.co.il'], kan: ['כאן', 'https://www.kan.org.il'],
  haaretz: ['הארץ', 'https://www.haaretz.co.il'], n12: ['N12', 'https://www.n12.co.il'], sport5: ['ספורט 5', 'https://www.sport5.co.il'],
};

/** [פיד Google, דקות אחורה, תמונה, [אתר, כותרת]...] */
const EVENTS = [
  ['israel', 24, 'bridge', ['ynet', 'גשר השקמים נפתח מחדש לתנועה אחרי שנתיים של עבודות'], ['kan', 'אחרי שנתיים: גשר השקמים נפתח לתנועה'], ['mako', 'גשר השקמים נפתח מחדש, אלפי נהגים כבר עברו'], ['walla', 'נפתח גשר השקמים: כך ייראו הסדרי התנועה החדשים'], ['maariv', 'גשר השקמים נפתח לתנועה הבוקר'], ['hayom', 'גשר השקמים נפתח אחרי שנתיים של עבודות ועיכובים'], ['haaretz', 'גשר השקמים נפתח לתנועה באיחור של חצי שנה']],
  ['business', 51, 'factory', ['globes', 'חברת אורן אנרגיה תרכוש את מפעלי גל-ים תמורת 2.4 מיליארד שקל'], ['calcalist', 'אורן אנרגיה רוכשת את מפעלי גל-ים ב-2.4 מיליארד שקל'], ['ynet', 'עסקת ענק: אורן אנרגיה תקנה את מפעלי גל-ים'], ['walla', 'מפעלי גל-ים נמכרים לאורן אנרגיה'], ['haaretz', 'אורן אנרגיה סיכמה על רכישת מפעלי גל-ים']],
  ['world', 77, 'harbor', ['kan', 'מדינות האיים חתמו על הסכם סחר משותף בנמל קורליה'], ['ynet', 'נחתם הסכם הסחר בין מדינות האיים בנמל קורליה'], ['mako', 'אחרי שלוש שנות משא ומתן: הסכם סחר בין מדינות האיים'], ['maariv', 'מדינות האיים חתמו בנמל קורליה על הסכם הסחר']],
  ['tech', 95, 'chip', ['geektime', 'הסטארטאפ צפון לבן הציג שבב שצורך עשירית מהחשמל'], ['calcalist', 'צפון לבן חושפת שבב חדש שצורך עשירית מהחשמל'], ['ynet', 'השבב של צפון לבן: עשירית מצריכת החשמל, אותם ביצועים']],
  ['sport', 130, 'stadium', ['sport5', 'כוכב השרון העפילה לגמר הגביע אחרי ניצחון 2:1 על אלוני הגליל'], ['ynet', 'כוכב השרון בגמר הגביע: 2:1 על אלוני הגליל'], ['walla', 'גמר הגביע: כוכב השרון ניצחה את אלוני הגליל 2:1'], ['mako', 'כוכב השרון עלתה לגמר הגביע']],
  ['science', 160, 'telescope', ['kan', 'טלסקופ הרמה גילה כוכב לכת עם אדי מים באטמוספירה'], ['ynet', 'אדי מים התגלו באטמוספירה של כוכב לכת בטלסקופ הרמה'], ['haaretz', 'טלסקופ הרמה מצא אדי מים בכוכב לכת מרוחק']],
  ['culture', 200, 'theater', ['mako', 'הסרט "שבעה חלונות" זכה בפרס הראשון בפסטיבל החוף'], ['walla', '"שבעה חלונות" זכה בפסטיבל החוף'], ['haaretz', 'פסטיבל החוף: הפרס הראשון לסרט "שבעה חלונות"']],
  ['israel', 220, null, ['kan', 'רכבת הלילה בקו השקמים תתחיל לפעול ביום ראשון'], ['walla', 'ביום ראשון: רכבת הלילה בקו השקמים מתחילה לפעול'], ['maariv', 'רכבת הלילה בקו השקמים יוצאת לדרך ביום ראשון']],
  ['business', 240, null, ['globes', 'מדד המחירים של ארץ אלון עלה ב-0.3% בנובמבר'], ['calcalist', 'מדד המחירים של ארץ אלון עלה ב-0.3%, פחות מהצפי'], ['ynet', 'ארץ אלון: מדד המחירים עלה בנובמבר ב-0.3%']],
  ['world', 260, null, ['kan', 'סופת השלג בהרי טורן סגרה את שדה התעופה המרכזי'], ['walla', 'שדה התעופה המרכזי נסגר בגלל סופת השלג בהרי טורן'], ['maariv', 'סופת שלג בהרי טורן: שדה התעופה המרכזי סגור']],
  ['health', 290, 'lab', ['ynet', 'בית החולים אלונים פתח מרכז חדש לשיקום לב'], ['kan', 'מרכז חדש לשיקום לב נפתח בבית החולים אלונים']],
  ['tech', 310, null, ['geektime', 'דפדפן אגם יחסום פרסומות מעקב כברירת מחדל'], ['calcalist', 'דפדפן אגם: פרסומות מעקב ייחסמו כברירת מחדל']],
  ['sport', 340, null, ['sport5', 'השחיינית נועם ברקת שברה את השיא הארצי ב-200 מטר גב'], ['ynet', 'שיא ארצי לנועם ברקת ב-200 מטר גב'], ['walla', 'נועם ברקת שברה את השיא הארצי ב-200 מטר גב']],
  ['culture', 380, null, ['mako', 'להקת קו המים תוציא אלבום ראשון אחרי תשע שנים'], ['ynet', 'אחרי תשע שנים: אלבום חדש ללהקת קו המים']],
  // ידיעות של אתר אחד בלבד. הן לא אמורות להופיע במסך.
  ['israel', 40, null, ['maariv', 'מתכון לעוגת תפוזים של סבתא']],
  ['tech', 60, null, ['geektime', 'חמש אוזניות מומלצות לסוף השבוע']],
];

const PRICES = {
  '^GSPC': [6912.4, 6874.1], '^IXIC': [23180.6, 23402.9], '^TA125.TA': [3521.7, 3498.2], 'TA35.TA': [3466.1, 3466.0],
  'ILS=X': [3.5214, 3.5381], 'EURILS=X': [4.1027, 4.0966], 'BTC-USD': [91_240.5, 86_120.3], 'GC=F': [4218.3, 4190.8], 'BZ=F': [63.42, 64.18],
  NVDA: [182.31, 174.9], 'TEVA.TA': [9120, 9288],
};
const CURRENCIES = { 'ILS=X': 'ILS', 'EURILS=X': 'ILS', 'TEVA.TA': 'ILA', '^TA125.TA': 'ILS', 'TA35.TA': 'ILS' };

/** יום מסחר שמתחיל בסגירה הקודמת ונגמר במחיר הנוכחי. */
function closes([price, previous], count = 60) {
  return Array.from({ length: count }, (_, i) => {
    const part = i / (count - 1);
    return previous + (price - previous) * part + Math.sin(i / 4) * Math.abs(price - previous) * 0.25 * (1 - part);
  });
}

export const symbols = { NVDA: 'NVIDIA Corporation', 'TEVA.TA': 'Teva Pharmaceutical Industries' };

/** @returns מיפוי של כתובת לתשובה, עבור fakeFetch. */
export function feedRoutes(now) {
  const routes = {};
  const direct = new Map(); // מזהה מקור → פריטים
  const google = new Map();
  EVENTS.forEach(([section, minutes, picture, ...reports], index) => {
    const date = new Date(now - minutes * 60_000).toUTCString();
    const entries = reports.map(([site, title]) => ({ title, outlet: SITES[site][0], outletUrl: SITES[site][1], link: `${SITES[site][1]}/test/${index}` }));
    if (reports.length > 1) google.set(section, [...(google.get(section) ?? []), googleItem({ ...entries[0], date, related: entries.slice(1) })]);
    reports.forEach(([site, title], i) => {
      const extra = `${i === 0 ? `<description><![CDATA[${title}. זהו תקציר לבדיקה, באורך שמתאים לתקציר רגיל של ידיעה באתר חדשות.]]></description>` : ''}${picture && i === 0 ? `<enclosure url="https://images.test/${picture}.jpg" type="image/jpeg"/>` : ''}`;
      for (const id of [site, `${site}-israel`]) {
        if (SOURCES.some((source) => source.id === id)) direct.set(id, [...(direct.get(id) ?? []), rssItem({ title, link: `${SITES[site][1]}/test/${index}`, date, extra })]);
      }
    });
  });
  for (const source of SOURCES) {
    if (source.lang !== 'he') continue;
    const items = source.kind === 'google' ? google.get(source.id.replace('google-', '')) : direct.get(source.id);
    routes[source.url] = rss(items ?? [], source.name);
  }
  for (const [symbol, prices] of Object.entries(PRICES)) {
    const kind = OVERVIEW.find((entry) => entry.symbol === symbol)?.kind;
    const body = chart(symbol, {
      currency: CURRENCIES[symbol] ?? 'USD', regularMarketPrice: prices[0], chartPreviousClose: prices[1], regularMarketTime: Math.round(now / 1000) - 120,
      priceHint: kind === 'currency' ? 4 : 2, longName: symbols[symbol] ?? '',
      currentTradingPeriod: { regular: { start: Math.round(now / 1000) - 18_000, end: Math.round(now / 1000) + 5_000 } },
    }, closes(prices));
    body.chart.result[0].timestamp = closes(prices).map((_, i) => Math.round(now / 1000) - (60 - i) * 300);
    routes[`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=5m&includePrePost=false`] = JSON.stringify(body);
  }
  return routes;
}
