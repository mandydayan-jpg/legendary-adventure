/**
 * זיהוי אחיד של אתר חדשות, כדי שאותו אתר לא ייספר פעמיים
 * (פעם מהפיד שלו ופעם מתוך Google News).
 */
const NAMES = {
  'ynet.co.il': ['ynet', 'ידיעות אחרונות', 'ידיעות'],
  'walla.co.il': ['וואלה', 'וואלה!', 'וואלה! חדשות', 'וואלה חדשות', 'walla'],
  'maariv.co.il': ['מעריב', 'מעריב אונליין', 'maariv'],
  'mako.co.il': ['mako', 'מאקו', 'n12', 'החדשות n12', 'חדשות 12', 'קשת 12'],
  'israelhayom.co.il': ['ישראל היום', 'israel hayom'],
  'haaretz.co.il': ['הארץ', 'haaretz'],
  'themarker.com': ['themarker', 'דה מרקר'],
  'globes.co.il': ['גלובס', 'globes'],
  'calcalist.co.il': ['כלכליסט', 'calcalist'],
  'calcalistech.com': ['ctech', 'calcalistech'],
  'bizportal.co.il': ['ביזפורטל', 'bizportal'],
  'ice.co.il': ['ice', 'אייס'],
  'kan.org.il': ['כאן', 'כאן חדשות', 'כאן 11', 'תאגיד השידור הישראלי'],
  '13tv.co.il': ['חדשות 13', 'רשת 13', 'reshet 13', 'ערוץ 13'],
  'now14.co.il': ['עכשיו 14', 'ערוץ 14', 'c14'],
  'inn.co.il': ['ערוץ 7', 'ערוץ שבע'],
  'srugim.co.il': ['סרוגים', 'srugim'],
  'kikar.co.il': ['כיכר השבת'],
  'davar1.co.il': ['דבר', 'davar'],
  'geektime.co.il': ['גיקטיים', 'geektime'],
  'sport5.co.il': ['ספורט 5', 'ערוץ הספורט', 'sport5'],
  'one.co.il': ['one', 'one - האתר מספר 1 בישראל'],
  'sport1.maariv.co.il': ['ספורט 1', 'ספורט1', 'sport1'],
};

const DISPLAY_NAMES = {
  'ynet.co.il': 'ynet',
  'walla.co.il': 'וואלה',
  'mako.co.il': 'mako',
  'maariv.co.il': 'מעריב',
  'israelhayom.co.il': 'ישראל היום',
  'globes.co.il': 'גלובס',
  'calcalist.co.il': 'כלכליסט',
  'geektime.co.il': 'גיקטיים',
  'bbci.co.uk': 'BBC',
  'theguardian.com': 'The Guardian',
  'nytimes.com': 'The New York Times',
  'dowjones.io': 'MarketWatch',
};

export const outletDisplayName = (id, fallback) => DISPLAY_NAMES[id] ?? fallback;

const BY_NAME = new Map(Object.entries(NAMES).flatMap(([domain, names]) => names.map((name) => [name.toLowerCase(), domain])));

const TWO_PART_SUFFIX = /\.(co|com|org|net|gov|ac|muni)\.[a-z]{2}$/;

export function domainOf(url) {
  let host;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (Object.hasOwn(NAMES, host)) return host;
  const parts = host.split('.');
  return parts.slice(TWO_PART_SUFFIX.test(host) ? -3 : -2).join('.');
}

export function outletId({ name = '', url = null }) {
  const byName = BY_NAME.get(name.trim().toLowerCase());
  if (byName) return byName;
  const domain = url && domainOf(url);
  if (domain) return domain;
  return name.trim().toLowerCase();
}
