import { findInstrument, kindOf } from '../markets/names.js';

/**
 * הבנת בקשות קצרות בכל סדר מילים: "איך הולך היום לאנבידיה?", "מה הסיפורים הגדולים בעולם".
 * הבקשה מובנת רק כשכל מילה בה מוכרת. מילה אחרת, כמו "למה", "אתמול" או "לא", משנה את הכוונה, ואז אין תשובה.
 */

const CATEGORY_WORDS = {
  israel: 'ישראל|הארץ|בארץ|בישראל|מהארץ|מישראל|מקומיות',
  world: 'העולם|עולם|בעולם|מהעולם|חוץ|חו"ל|בחו"ל|בינלאומיות',
  business: 'כלכלה|הכלכלה|בכלכלה|כלכליות|עסקים|העסקים|בעסקים|השקעות|בהשקעות|שוק ההון|בשוק ההון',
  tech: 'טכנולוגיה|בטכנולוגיה|הטכנולוגיה|הייטק|בהייטק|היי טק',
  science: 'מדע|במדע|בריאות|בבריאות|הבריאות|המדע|רפואה|ברפואה',
  sport: 'ספורט|בספורט|הספורט',
  culture: 'תרבות|בתרבות|התרבות|בידור|בבידור',
};
export const CATEGORY = Object.values(CATEGORY_WORDS).join('|');
export const categoryOf = (word) => Object.keys(CATEGORY_WORDS).find((id) => CATEGORY_WORDS[id].split('|').includes(word));

const words = (...lists) => new Set(lists.join(' ').split(/\s+/));
const COMMON = 'מה איך כמה האם זה הוא היא הם הן את של על עם לי לנו קצת אצלנו היום עכשיו כרגע הבוקר הערב הלילה';

const PRICE = words(COMMON, `מצב המצב מחיר המחיר שער השער שווי השווי שווה עולה עולים עולות עומד עומדת עומדים נסחר נסחרת נסחרים הולך הולכת הולכים
  עושה עושים עושות נראה נראית נראים נראות מתנהג מתנהגת מתנהגים עלה עלתה עלו ירד ירדה ירדו יורד יורדת יורדים יורדות התחזק התחזקה נחלש נחלשה או
  סיים סיימה סיימו סגר סגרה סגרו נסגר נסגרה נסגרו פתחה נפתח נפתחה ירוק ירוקה בירוק אדום אדומה באדום חזק חזקה חלש חלשה שוויו שוויה מחירו מחירה מצבו מצבה
  מניה המניה מניית גרף הגרף מטבע המטבע בורסה הבורסה בבורסה בערך בדיוק אחוז אחוזים באחוזים
  בכמה באיזה במחיר בסגירה הסגירה מסחר המסחר במסחר נתונים הנתונים`);
const AGAINST_SHEKEL = words('מול לעומת שקל השקל לשקל שקלים בשקלים');
const COMPUTER = words(COMMON, 'מצב המצב סטטוס מרגיש עובד מתפקד נראה יש נשאר נשארו פנוי פנויים תפוס תפוסים בשימוש מקום שטח עומס העומס עמוס אחוז אחוזים בסדר תקין עוד שלי');
const NEWS = words(COMMON, `מאז שקרה שקורה שהיה שאני שכדאי צריך צריכה לדעת אחר אחרת יש איזה איזו אילו חדש חדשים קורה קרה קרו היה היו הולך נשמע משהו דבר הדבר דברים הדברים כל מצב המצב בתחום סיכום תקציר הכי ביותר
  גדול הגדול הגדולה גדולים הגדולים גדולות הגדולות חשוב החשוב החשובה חשובים החשובים חשובות החשובות מעניין המעניין מעניינת מעניינים המעניינים מעניינות המעניינות
  חם חמים החמים חמות החמות עיקר העיקר עיקרי העיקרי עיקריים העיקריים עיקריות העיקריות מרכזי המרכזי המרכזית מרכזיים המרכזיים המרכזיות ראשי הראשי ראשיות הראשיות
  אחרון האחרון האחרונה אחרונים האחרונים אחרונות האחרונות`);
const NEWS_ITEMS = words('חדשות החדשות בחדשות מהחדשות כותרות הכותרות כותרת הכותרת סיפורים הסיפורים סיפור הסיפור כתבות הכתבות ידיעות הידיעות עדכונים העדכונים מבזקים המבזקים');

const inside = (list) => new RegExp(`(?:^| )(?:${list})(?= |$)`);
const MARKETS = inside('[בלמ]?ה?(?:בורסה|בורסות|שוק|שווקים|מניות|מדדים)');
const MY_STOCKS = inside('[בלמ]?ה?מניות שלי|[בלמ]?ה?רשימת ה?מעקב|[בלמ]?ה?מעקב(?: שלי)?');
const MACHINE = inside('[בלמ]?ה?(?:מחשב|דיסק|זיכרון|מעבד)');
const IN_CATEGORY = inside(CATEGORY);
/** "יש משהו חשוב שאני צריך לדעת?" ו"מה קרה מאז הבוקר" הן בקשות לחדשות גם בלי המילה עצמה. */
const SOMETHING_NEW = /(?:^| )(?:משהו (?:חדש|חשוב|מעניין|גדול)|מה (?:עוד )?(?:קרה|קורה|חדש|היה|הולך))(?= |$)/;
/** "מה זה ביטקוין" היא שאלה על המשמעות, ולא על המחיר. */
const DEFINITION = /(?:^| )מה (?:זה|זו|זאת|הוא|היא|הם|הן)(?= |$)/;

const only = (text, ...known) => text.split(' ').filter(Boolean).every((word) => known.some((set) => set.has(word)));

/** מוצא במשפט שם מוכר של מניה, מטבע או מדד, גם עם אות שימוש: "לאנבידיה", "בדולר". */
function instrumentIn(text, watchlist) {
  const parts = text.split(' ');
  for (let size = Math.min(4, parts.length); size > 0; size -= 1) {
    for (let start = 0; start + size <= parts.length; start += 1) {
      const phrase = parts.slice(start, start + size).join(' ');
      const found = [phrase, phrase.replace(/^[ולבמ]-?/, '')].map((name) => findInstrument(name, watchlist)).find((instrument) => instrument?.name);
      if (found) return { found, rest: [...parts.slice(0, start), ...parts.slice(start + size)].join(' ') };
    }
  }
  return null;
}

export function askedAbout(input, watchlist = []) {
  const text = input.replace(/[\s,]+/g, ' ').trim().replace(/(^| )[במ]?עולם ה(?=(?:טכנולוגיה|ספורט|תרבות|עסקים|כלכלה|בידור|בריאות|מדע)(?: |$))/, '$1ה');
  const isNews = SOMETHING_NEW.test(text) || text.split(' ').some((word) => NEWS_ITEMS.has(word));
  if (DEFINITION.test(text) && !isNews) return null;
  const instrument = instrumentIn(text, watchlist);
  if (instrument && only(instrument.rest, PRICE, ...(kindOf(instrument.found.symbol) === 'currency' ? [AGAINST_SHEKEL] : []))) return { type: 'quote', ...instrument.found };
  if (MY_STOCKS.test(text) && only(text.replace(MY_STOCKS, ''), PRICE)) return { type: 'watchlist' };
  if (MARKETS.test(text) && only(text.replace(new RegExp(MARKETS, 'g'), ''), PRICE)) return { type: 'markets' };
  if (MACHINE.test(text) && only(text.replace(new RegExp(MACHINE, 'g'), ''), COMPUTER)) return { type: 'system' };
  const category = text.match(IN_CATEGORY)?.[0].trim();
  return (category || isNews) && only(text.replace(IN_CATEGORY, ''), NEWS, NEWS_ITEMS) ? { type: 'news', category: category ? categoryOf(category) : null } : null;
}

const SOUND = words('קול הקול ווליום הווליום שמע השמע עוצמה העוצמה עוצמת סאונד הסאונד מוזיקה המוזיקה');
const AROUND_SOUND = words('את של לי קצת טיפה מעט עוד יותר רגע שוב עכשיו בבקשה זה חזק חלש רועש מדי');
const LOUDER = { הגבר: 'up', העלה: 'up', הנמך: 'down', הורד: 'down', השתק: 'mute' };

/** "זה חזק מדי, תנמיך קצת", "תוריד טיפה את הווליום", "יותר חזק". @param verbOf מחזיר את הצורה הקבועה של פועל. */
export function askedVolume(input, verbOf) {
  const parts = input.split(/[\s,]+/).filter(Boolean);
  const verbs = [...new Set(parts.map(verbOf).filter(Boolean))];
  if (verbs.length > 1 || !parts.every((word) => verbOf(word) || SOUND.has(word) || AROUND_SOUND.has(word))) return null;
  const [verb] = verbs;
  if (!verb) {
    const [quiet, loud] = [parts.includes('חלש'), parts.includes('חזק') || parts.includes('רועש')];
    if (quiet === loud) return null;
    // "חלש לי" הוא "חלש מדי".
    if (parts.includes('מדי') || parts.includes('לי')) return quiet ? 'up' : 'down';
    return parts.includes('יותר') ? (quiet ? 'down' : 'up') : null;
  }
  // "תוריד" ו"תעלה" לבד הם לא על הקול.
  return ['העלה', 'הורד'].includes(verb) && !parts.some((word) => SOUND.has(word)) ? null : LOUDER[verb] ?? null;
}
