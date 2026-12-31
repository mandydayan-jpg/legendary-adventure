/** מה שמוצג בפאנל השווקים. */
export const OVERVIEW = [
  { symbol: '^GSPC', name: 'S&P 500', kind: 'index' },
  { symbol: '^IXIC', name: 'נאסד"ק', kind: 'index' },
  { symbol: '^TA125.TA', name: 'ת"א 125', kind: 'index' },
  { symbol: 'TA35.TA', name: 'ת"א 35', kind: 'index' },
  { symbol: 'ILS=X', name: 'דולר / שקל', kind: 'currency' },
  { symbol: 'EURILS=X', name: 'אירו / שקל', kind: 'currency' },
  { symbol: 'BTC-USD', name: 'ביטקוין', kind: 'crypto' },
  { symbol: 'GC=F', name: 'זהב', kind: 'commodity' },
  { symbol: 'BZ=F', name: 'נפט ברנט', kind: 'commodity' },
];

/** שמות נפוצים בעברית והסימול שלהם. שם שלא מופיע כאן לא מנחשים: מבקשים סימול. */
const NAMES = [
  ['^GSPC', 'S&P 500', 's&p', 's&p 500', 'sp500', 'אס אנד פי', 'אס אנד פי 500'],
  ['^IXIC', 'נאסד"ק', 'נאסדק', 'nasdaq'],
  ['^DJI', 'דאו ג׳ונס', 'דאו גונס', 'dow jones'],
  ['^TA125.TA', 'ת"א 125', 'תא 125', 'תל אביב 125', 'הבורסה בתל אביב'],
  ['TA35.TA', 'ת"א 35', 'תא 35', 'תל אביב 35'],
  ['ILS=X', 'דולר / שקל', 'דולר', 'הדולר', 'שער הדולר', 'שקל'],
  ['EURILS=X', 'אירו / שקל', 'אירו', 'האירו', 'יורו', 'היורו'],
  ['GBPILS=X', 'ליש"ט / שקל', 'פאונד', 'לירה שטרלינג', 'ליש"ט'],
  ['BTC-USD', 'ביטקוין', 'bitcoin', 'btc'],
  ['ETH-USD', 'איתריום', 'אתריום', 'ethereum', 'eth'],
  ['SOL-USD', 'סולנה', 'solana'],
  ['XRP-USD', 'ריפל', 'xrp'],
  ['GC=F', 'זהב', 'gold'],
  ['SI=F', 'מתכת הכסף', 'silver'],
  ['BZ=F', 'נפט ברנט', 'נפט', 'ברנט'],
  ['AAPL', 'אפל', 'apple'],
  ['MSFT', 'מיקרוסופט', 'microsoft'],
  ['GOOGL', 'גוגל', 'אלפבית', 'google', 'alphabet'],
  ['AMZN', 'אמזון', 'amazon'],
  ['META', 'מטא', 'פייסבוק', 'facebook'],
  ['NVDA', 'אנבידיה', 'אנווידיה', 'nvidia'],
  ['TSLA', 'טסלה', 'tesla'],
  ['NFLX', 'נטפליקס', 'netflix'],
  ['AMD', 'איי אם די'],
  ['INTC', 'אינטל', 'intel'],
  ['PLTR', 'פלנטיר', 'palantir'],
  ['AVGO', 'ברודקום', 'broadcom'],
  ['ORCL', 'אורקל', 'oracle'],
  ['DIS', 'דיסני', 'disney'],
  ['UBER', 'אובר'],
  ['BA', 'בואינג', 'boeing'],
  ['KO', 'קוקה קולה', 'coca cola'],
  ['MCD', 'מקדונלדס'],
  ['TEVA', 'טבע'],
  ['CHKP', 'צ׳ק פוינט', 'צק פוינט', 'check point'],
  ['NICE', 'נייס'],
  ['WIX', 'וויקס'],
  ['MNDY', 'מאנדיי', 'monday'],
  ['ESLT.TA', 'אלביט', 'אלביט מערכות'],
  ['LUMI.TA', 'בנק לאומי', 'לאומי'],
  ['POLI.TA', 'בנק הפועלים', 'הפועלים', 'פועלים'],
  ['DSCT.TA', 'בנק דיסקונט', 'דיסקונט'],
  ['MZTF.TA', 'מזרחי טפחות', 'בנק מזרחי'],
  ['BEZQ.TA', 'בזק'],
  ['ICL.TA', 'כיל', 'איי סי אל'],
  ['TSEM.TA', 'טאואר'],
  ['NVMI.TA', 'נובה'],
  ['ELAL.TA', 'אל על'],
  ['STRS.TA', 'שטראוס'],
  ['SAE.TA', 'שופרסל'],
];

const plain = (text) => String(text ?? '').normalize('NFC').toLowerCase().replace(/[׳״'"’`]/g, '').replace(/\s*\/\s*/g, ' ').replace(/\s+/g, ' ').trim();

const BY_NAME = new Map();
for (const [symbol, name, ...aliases] of NAMES) {
  for (const label of [symbol, name, ...aliases]) BY_NAME.set(plain(label), { symbol, name });
}
const KINDS = new Map(OVERVIEW.map((entry) => [entry.symbol, entry.kind]));

export function kindOf(symbol) {
  if (KINDS.has(symbol)) return KINDS.get(symbol);
  if (symbol.endsWith('-USD')) return 'crypto';
  if (symbol.endsWith('=X')) return 'currency';
  if (symbol.endsWith('=F')) return 'commodity';
  return symbol.startsWith('^') ? 'index' : 'stock';
}

/**
 * מזהה מניה, מטבע או מדד לפי שם או סימול. מחזיר null כשלא בטוח.
 * סימול שנכתב באותיות גדולות באנגלית מתקבל כמו שהוא, ונבדק מול ספק הנתונים.
 */
export function findInstrument(text, watchlist = []) {
  const wanted = plain(text);
  if (!wanted) return null;
  const mine = watchlist.find((entry) => plain(entry.symbol) === wanted || plain(entry.name) === wanted);
  if (mine) return { symbol: mine.symbol, name: mine.name };
  const known = BY_NAME.get(wanted) ?? BY_NAME.get(wanted.replace(/^ה/, ''));
  if (known) return known;
  const raw = String(text).trim();
  return /^[A-Z^][A-Z0-9.^=-]{0,14}$/.test(raw) ? { symbol: raw, name: '' } : null;
}
