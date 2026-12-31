import { folderByAlias } from '../actions/paths.js';
import { isKnownApp } from '../actions/system.js';
import { looksLikeAddress, siteByName } from '../actions/web.js';
import { findInstrument } from '../markets/names.js';

/**
 * הבנת פקודות בעברית לפי כללים קבועים, בלי AI ובלי ניחושים.
 * מחזיר כוונה אחת ברורה, או null כשהמשפט לא מוכר.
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
const CATEGORY = Object.values(CATEGORY_WORDS).join('|');
const categoryOf = (word) => Object.keys(CATEGORY_WORDS).find((id) => CATEGORY_WORDS[id].split('|').includes(word));

const OPEN = '(?:פתח|פתחי|תפתח|תפתחי|לפתוח|הפעל|הפעילי|תפעיל|תפעילי|להפעיל|open)';
const CLOSE = '(?:סגור|סגרי|תסגור|תסגרי|לסגור|close)';
const SEARCH = '(?:חפש|חפשי|תחפש|תחפשי|לחפש|מצא|מצאי|תמצא|תמצאי|למצוא)';
const SEND = '(?:שלח|שלחי|תשלח|תשלחי|לשלוח|כתוב|כתבי|תכתוב|תכתבי|לכתוב)';
const EMAIL = '(?:הודעת\\s+)?(?:מייל|אימייל|דוא"ל|דואל|email)';
const WHATSAPP = '(?:הודעת\\s+|הודעה\\s+ב-?)?(?:וואטסאפ|ווטסאפ|ווצאפ|וואצאפ|whatsapp)|הודעה';
const COMPUTER = '(?:ה?מחשב)';
const HANDS = '(?:ה?ידיים|ה?שליטה (?:בידיים|עם הידיים)|ה?מצלמה)';
const NAME = "ג[׳'’]?א?רוויס|jarvis";
const TODAY = '(?: היום| עכשיו| כרגע| הבוקר| הערב)?';
const WHATS_NEW = `(?:מה|יש(?: משהו)?) (?:חדש|קורה|קרה|היה)${TODAY}`;
const UPDATE_ME = '(?:עדכן|עדכני|תעדכן|תעדכני) אותי';
const MARKETS = '(?:ה?(?:שווקים|שוק|בורסה|מניות|מניות שלי|מדדים)|וול סטריט)';
const STOCK = '(?:מניית |ה?מניה (?:של )?)?';
const WATCHLIST = '(?:רשימת )?ה?(?:מעקב|מניות|רשימה)(?: שלי)?';

const rule = (source, handler) => [new RegExp(`^(?:${source})$`, 'is'), handler];
const intent = (type, extra = {}) => () => ({ type, ...extra });
const act = (action, params = {}) => () => ({ type: 'action', action, params });

/** פקודות עם תוכן חופשי. נבדקות על הטקסט המקורי, כדי שאף תו בתוכן לא ישתנה. */
const VERBATIM_RULES = [
  rule('(?:הרץ|הריצי|תריץ|תריצי|להריץ)\\s+(?:את\\s+)?ה?פקודה(?:\\s*:|\\s)\\s*(.+)', (m) => ({ type: 'action', action: 'run_command', params: { command: m[1].trim() } })),
  rule('(?:(?:רשום|רשמי|תרשום|תרשמי|כתוב|כתבי|תכתוב|תכתבי|שמור|שמרי|תשמור|תשמרי|צור|הוסף)\\s+(?:לי\\s+)?)?(?:פתק|פתקית)(?:\\s+חדשה?)?(?:\\s*[:\\-–,]|\\s)\\s*(.+)', (m) => ({ type: 'action', action: 'create_note', params: { text: m[1].trim() } })),
  rule('(?:רשום|רשמי|תרשום|תרשמי)(?:\\s+(?:לי|לעצמי))?\\s*[:\\-–]\\s*(.+)', (m) => ({ type: 'action', action: 'create_note', params: { text: m[1].trim() } })),
];

const RULES = [
  // עצירה ואישור. קודמים לכל השאר, כדי שעצירה תמיד תעבוד.
  rule('עצור|עצרי|תעצור|תעצרי|עצור הכול|עצור הכל|תעצור הכול|תעצור הכל|בטל|בטלי|תבטל|תבטלי|בטל הכול|בטל הכל|ביטול|stop', intent('stop', { cancel: true })),
  rule('שקט|שתוק|שתקי|די|מספיק|תפסיק|תפסיקי|הפסק', intent('stop', { cancel: false })),
  rule('כן|אשר|אשרי|תאשר|תאשרי|מאשר|מאשרת|אני מאשר|אני מאשרת|אישור|מאושר', intent('approveBySpeech')),

  // תדריך
  rule('wake up.*|daddy.?s home.*|התעורר|התעוררי|קום|קומי|הגעתי(?: הביתה)?|חזרתי(?: הביתה)?|אני בבית', intent('briefing')),
  rule(`בוקר טוב|צהריים טובים|ערב טוב|תדריך(?: (?:בוקר|ערב|יומי))?|${UPDATE_ME}|מה (?:נשמע|המצב|העניינים)|${WHATS_NEW}|סיכום(?: היום)?|עדכון`, intent('briefing')),
  rule('עזרה|פקודות|help|תעזור לי|תעזרי לי|מה (?:את|אתה) (?:יודע|יודעת|יכול|יכולה) לעשות|מה אפשר (?:לבקש|לעשות|להגיד)|איך (?:זה עובד|משתמשים .+)', intent('help')),
  rule(`(?:(?:היי|הי|הלו|שלום)(?: ${NAME})?|${NAME})`, intent('greeting')),
  rule(`תודה(?: רבה| לך)?(?: ${NAME})?`, intent('thanks')),
  rule('רענן|רענני|תרענן|תרענני|(?:רענן|רענני|תרענן|תרענני) (?:את )?(?:החדשות|הנתונים|השווקים|הכול|הכל)', intent('refresh')),

  // המסך והידיים
  rule(`(?:הפעל|הפעילי|תפעיל|תפעילי|להפעיל|הדלק|תדליק) (?:את )?${HANDS}|שליטה (?:בידיים|עם הידיים)`, intent('screen', { what: 'handsOn' })),
  rule(`(?:כבה|כבי|תכבה|תכבי|לכבות) (?:את )?${HANDS}`, intent('screen', { what: 'handsOff' })),
  rule('הדרכה|הדרכת (?:ה)?ידיים|(?:איך|תלמד אותי|תלמדי אותי|למד אותי) (?:מזיזים|להזיז|תופסים|לתפוס|לשלוט|שולטים)(?: .*)?', intent('screen', { what: 'handsTutorial' })),
  rule('(?:סדר|סדרי|תסדר|תסדרי|לסדר|החזר|תחזיר|תחזירי) (?:את )?(?:ה?מסך|ה?פאנלים|ה?לוח)(?: למקום)?', intent('screen', { what: 'tidy' })),

  // שעה ותאריך
  rule('מה השעה(?: עכשיו)?', intent('time')),
  rule('מה התאריך(?: היום)?|איזה (?:יום|תאריך)(?: היום| זה)?', intent('date')),

  // המחשב עצמו
  rule(`(?:כבה|כבי|תכבה|תכבי|לכבות|סגור|תסגור) (?:את )?${COMPUTER}`, act('power', { mode: 'shutdown' })),
  rule(`(?:הפעל|הפעילי|תפעיל|תפעילי|להפעיל) (?:את ${COMPUTER} )?מחדש(?: את ${COMPUTER})?|(?:אתחל|תאתחל|אתחלי)(?: את)? ?${COMPUTER}?|ריסטרט`, act('power', { mode: 'restart' })),
  rule(`(?:מצב )?שינה|(?:הכנס|תכניס|העבר|תעביר) (?:את )?${COMPUTER} ל(?:מצב )?שינה|(?:הרדם|תרדים|תרדימי) (?:את )?${COMPUTER}`, act('power', { mode: 'sleep' })),
  rule('(?:בטל|בטלי|תבטל|תבטלי|עצור|תעצור) (?:את )?ה?כיבוי', act('cancel_power')),
  rule(`(?:נעל|נעלי|תנעל|תנעלי|לנעול) (?:את )?(?:${COMPUTER}|המסך|מסך)|נעילה`, act('lock_screen')),
  rule('(?:צלם|צלמי|תצלם|תצלמי|לצלם) (?:את )?ה?מסך|(?:תעשה |תעשי |עשה |עשי )?צילום מסך|screenshot', act('screenshot')),
  rule('(?:הגבר|הגבירי|תגביר|תגבירי|להגביר)(?: (?:את )?ה?(?:שמע|ווליום|עוצמה|קול|מוזיקה))?', act('volume', { direction: 'up' })),
  rule('(?:הנמך|הנמיכי|תנמיך|תנמיכי|להנמיך|החלש|תחליש)(?: (?:את )?ה?(?:שמע|ווליום|עוצמה|קול|מוזיקה))?', act('volume', { direction: 'down' })),
  rule('(?:השתק|השתיקי|תשתיק|תשתיקי|להשתיק)(?: (?:את )?ה?(?:שמע|ווליום|קול|מוזיקה|מחשב))?|בטל השתקה', act('volume', { direction: 'mute' })),
  rule(`(?:מה )?ה?(?:מצב|סטטוס)(?: של)? ב?${COMPUTER}|${WHATS_NEW} (?:במחשב|עם המחשב)|כמה (?:מקום פנוי|מקום נשאר|זיכרון פנוי)(?: ${COMPUTER}| במחשב| בדיסק)?`, intent('system')),

  rule('(?:תזכיר|תזכירי|הזכר|להזכיר) לי .+', intent('noReminders')),

  // תיקיות וקבצים
  rule('(?:צור|צרי|תיצור|תיצרי|תצור|פתח|תפתח) תיקי(?:י)?ה חדשה(?: בשם)? (.+?)(?: ב-?(שולחן העבודה|מסמכים|הורדות|תמונות))?|(?:צור|צרי|תיצור|תיצרי|תצור) תיקי(?:י)?ה(?: בשם)? (.+?)(?: ב-?(שולחן העבודה|מסמכים|הורדות|תמונות))?', (m) => ({
    type: 'action', action: 'create_folder', params: { name: (m[1] ?? m[3]).trim(), folder: m[2] ?? m[4] ?? 'שולחן העבודה' },
  })),
  rule(`(?:${SEARCH}|${OPEN}|איפה) (?:לי )?(?:את )?ה?(?:קובץ|מסמך|קבצים|קובץ בשם)(?: בשם| של)? (.+)`, (m) => ({ type: 'files', query: m[1].trim() })),
  rule(`${SEARCH} (?:לי )?ב(?:מחשב|קבצים) (?:את )?(.+)`, (m) => ({ type: 'files', query: m[1].trim() })),
  rule(`${OPEN} (?:את )?(?:ה?תיקיי?ה|ה?תיקיית|ספריית)(?: של)? (.+)`, (m) => folder(m[1])),

  // שווקים. לפני החדשות, כי "מה קורה בבורסה" הוא בקשה למחירים.
  rule(`(?:(?:מה |איך )?(?:ה?מצב (?:של |ב)?|(?:קורה|חדש)${TODAY} (?:עם |ב)|עם |עוש(?:ה|ים) |נ(?:סגר|פתח)(?:ה|ו)? )?)?${MARKETS}${TODAY}|רשימת ה?מעקב`, intent('markets')),

  // חדשות
  rule(`(?:מה )?ה?(?:חדשות|כותרות)(?: האחרונות| הגדולות| הראשיות)?${TODAY}|(?:${WHATS_NEW}|מה(?: יש)?) בחדשות${TODAY}|(?:${WHATS_NEW}|(?:מה )?ה?חדשות) (?:ב|מה)?ארץ ו(?:ב|מה)?עולם${TODAY}`, intent('news', { category: null })),
  rule(`(?:מה )?ה?חדשות (?:על )?(?:ה|ב|מ)?(${CATEGORY})${TODAY}|${WHATS_NEW} (?:בעולם |בתחום )?(${CATEGORY})${TODAY}`, (m) => ({ type: 'news', category: categoryOf(m[1] ?? m[2]) ?? categoryOf(`ה${m[1] ?? m[2]}`) ?? null })),
  rule(`(?:${SEARCH} (?:לי )?|יש )?ה?(?:חדשות|כתבות|כתבה|עדכונים|עדכון) (?:על|בנושא|לגבי) (.+?)${TODAY}|${WHATS_NEW} (?:על|עם|לגבי|אצל) (.+?)${TODAY}|מה (?:אומרים|כותבים|מדווחים) (?:על|לגבי) (.+?)${TODAY}|${UPDATE_ME} (?:על|בנושא|לגבי) (.+?)${TODAY}`, topic),
  rule(`${OPEN} (?:את )?(?:ה)?(?:כתבה|סיפור|כותרת) (?:מספר )?(?:ה)?(ראשונה|ראשון|שנייה|שניה|שני|שלישית|שלישי|רביעית|רביעי|חמישית|חמישי|[1-5])`, (m) => ({ type: 'openStory', index: ordinal(m[1]) })),

  // מניות ומטבעות
  rule(`(?:הוסף|הוסיפי|תוסיף|תוסיפי) (?:את )?${STOCK}(.+?) ל${WATCHLIST}|(?:עקוב|עקבי|תעקוב|תעקבי) (?:אחרי|אחר) ${STOCK}(.+)`, (m) => ({ type: 'watch', op: 'add', query: (m[1] ?? m[2]).trim() })),
  rule(`(?:הוסף|הוסיפי|תוסיף|תוסיפי) (?:את )?${STOCK}(.+)`, (m, watchlist) => (findInstrument(m[1], watchlist) ? { type: 'watch', op: 'add', query: m[1].trim() } : null)),
  rule(`(?:הסר|הסירי|תסיר|תסירי|מחק|תמחק|הורד|תוריד) (?:את )?${STOCK}(.+?) מ${WATCHLIST}|(?:הפסק|תפסיק|תפסיקי) לעקוב (?:אחרי|אחר) ${STOCK}(.+)`, (m) => ({ type: 'watch', op: 'remove', query: (m[1] ?? m[2]).trim() })),
  rule(`(?:(?:מה|כמה) )?ה?(?:מחיר|שער|שווי)(?: של)? ${STOCK}(.+?)${TODAY}|(?:מה (?:מצב|עם) )?(?:מניית|ה?מניה של) (.+?)${TODAY}|(?:כמה (?:עולה|שווה)|מה (?:מצב|עם)) ${STOCK}(.+?)${TODAY}|(?:מה|כמה|איך) ([א-ת].*?)${TODAY}`, (m, watchlist) => quote(m.slice(1).find(Boolean), watchlist)),

  // נושא חופשי. אחרון, כי כל מה שלמעלה מדויק יותר.
  rule(`(?:מה )?ה?חדשות (?:ב-)?(.+?)${TODAY}|(?:${WHATS_NEW}|מה ה?מצב) ב-?(.+?)${TODAY}`, topic),

  // אינטרנט
  rule(`${SEARCH} (?:לי )?ביוטיוב (?:את )?(.+)`, (m) => ({ type: 'action', action: 'open_url', params: { url: `https://www.youtube.com/results?search_query=${encodeURIComponent(m[1].trim())}` } })),
  rule(`${SEARCH} (?:לי )?(?:ב(?:גוגל|אינטרנט|רשת|google) )?(?:על )?(.+)|(?:גגל|תגגל|גוגל) (.+)`, (m) => ({ type: 'action', action: 'web_search', params: { query: (m[1] ?? m[2]).trim() } })),
  rule(`${OPEN} (?:לי )?(?:את )?ה?אתר(?: של| ה)? ?(.+)`, (m) => site(m[1])),
  rule(`${OPEN} (?:לי )?(?:את )?ה?(?:תוכנה|תוכנת|אפליקציה|אפליקציית)(?: של)? (.+)`, (m) => ({ type: 'action', action: 'open_app', params: { name: m[1].trim() } })),
  rule(`${OPEN} (?:לי )?(?:את )?(.+)`, (m) => openAnything(m[1])),
  rule(`${CLOSE} (?:את )?(?:ה?תוכנה |תוכנת |ה?אפליקציה |אפליקציית )?(.+)`, (m) => ({ type: 'action', action: 'close_app', params: { name: m[1].trim() } })),
];

function ordinal(word) {
  if (/^\d$/.test(word)) return Number(word) - 1;
  return ['ראשונ|ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי'].findIndex((stem) => new RegExp(`^(?:${stem})`).test(word));
}

const trimmed = (text) => text.trim().replace(/[.!?]+$/, '');

function folder(name) {
  const clean = trimmed(name);
  return folderByAlias(clean) ? { type: 'action', action: 'open_folder', params: { path: clean } } : { type: 'files', query: clean, kind: 'folder' };
}

function site(name) {
  const clean = trimmed(name).replace(/^של /, '');
  const url = siteByName(clean) ?? (looksLikeAddress(clean) ? clean : null);
  return url ? { type: 'action', action: 'open_url', params: { url } } : { type: 'unknownSite', name: clean };
}

function openAnything(name) {
  const clean = trimmed(name);
  if (looksLikeAddress(clean)) return { type: 'action', action: 'open_url', params: { url: clean } };
  if (folderByAlias(clean)) return { type: 'action', action: 'open_folder', params: { path: clean } };
  if (isKnownApp(clean)) return { type: 'action', action: 'open_app', params: { name: clean } };
  const url = siteByName(clean);
  if (url) return { type: 'action', action: 'open_url', params: { url } };
  return { type: 'action', action: 'open_app', params: { name: clean } };
}

function topic(match) {
  return { type: 'newsTopic', query: match.slice(1).find(Boolean).trim() };
}

function quote(name, watchlist) {
  const instrument = findInstrument(trimmed(name), watchlist);
  return instrument ? { type: 'quote', ...instrument } : null;
}

// "שאני מאחר" הוא "אני מאחר". רק מילים שבהן האות ש היא בוודאות מילת קישור.
const CONJUNCTION = /^ש(אני|אנחנו|הוא|היא|הם|הן|זה|יש|אין|לא|כבר|הכול|הכל)(?=\s|$)/;

function cleanMessage(text) {
  return text.replace(/^[\s:,\-–]+/, '').replace(/^["“](.*)["”]$/s, '$1').replace(CONJUNCTION, '$1').trim();
}

/** מפריד בין הנמען לתוכן. נמען מזוהה רק מול אנשי הקשר, או כמספר או כתובת מלאים. */
function splitRecipient(rest, contacts) {
  const direct = rest.match(/^([^\s@,:]+@[^\s@,:]+\.[a-z]{2,}|\+?\d[\d\-().]{6,}\d|\+?\d{2,4}(?: \d{2,4}){2,3})(?=[\s:,]|$)/i);
  if (direct) return { to: direct[1], text: cleanMessage(rest.slice(direct[1].length)) };
  const words = [...rest.matchAll(/[^\s:,]+/g)];
  for (let count = Math.min(words.length, 5); count > 0; count -= 1) {
    const end = words[count - 1].index + words[count - 1][0].length;
    const name = rest.slice(0, end);
    if (/[:,]/.test(name)) continue;
    if (contacts.find(name).length) return { to: name, text: cleanMessage(rest.slice(end)) };
  }
  // בלי איש קשר מתאים: המילה הראשונה היא כנראה השם, והמסך יבקש להשלים.
  const [name, ...others] = rest.includes(':') ? [rest.slice(0, rest.indexOf(':')), rest.slice(rest.indexOf(':') + 1)] : [words[0]?.[0] ?? '', words[0] ? rest.slice(words[0].index + words[0][0].length) : ''];
  return { to: name.trim(), text: cleanMessage(others.join('')), unknown: true };
}

function message(text, contacts) {
  const start = text.match(new RegExp(`^${SEND}\\s+(?:לי\\s+)?(?:(${EMAIL})|(${WHATSAPP}))\\s+(?:חדשה?\\s+)?(?:אל\\s+|ל-?\\s?)(.+)$`, 'is'));
  const middle = text.match(new RegExp(`^${SEND}\\s+(?:אל\\s+|ל-?)(.+?)\\s+ב?(?:(${EMAIL})|(${WHATSAPP}))(?:[\\s:,]+(.*))?$`, 'is'));
  let channel;
  let split;
  if (start) {
    channel = start[1] ? 'email' : 'whatsapp';
    split = splitRecipient(start[3].trim(), contacts);
    // "שלח הודעה לדנה בוואטסאפ ..." - שם הערוץ בא אחרי הנמען.
    const late = split.text.match(new RegExp(`^ב(?:(${EMAIL})|(?:${WHATSAPP}))(?=[\\s:,]|$)`, 'i'));
    if (late) {
      channel = late[1] ? 'email' : 'whatsapp';
      split.text = cleanMessage(split.text.slice(late[0].length));
    }
  } else if (middle && (contacts.find(middle[1]).length || splitRecipient(middle[1], contacts).text === '')) {
    channel = middle[2] ? 'email' : 'whatsapp';
    split = { ...splitRecipient(middle[1], contacts), text: cleanMessage(middle[4] ?? '') };
  } else {
    const plain = text.match(new RegExp(`^${SEND}\\s+(?:אל\\s+|ל-?)(.+)$`, 'is'));
    if (!plain || /^י(\s|$)/.test(plain[1])) return null; // "שלח לי" הוא לא שליחה לאדם אחר
    split = splitRecipient(plain[1].trim(), contacts);
    // "כתוב לי שיר" הוא בקשה, אבל "שלח ליוסי" הוא הודעה גם כשיוסי לא באנשי הקשר.
    if (split.unknown && !/^(?:ת|ל)?שלח/.test(text)) return null;
    channel = split.to.includes('@') ? 'email' : 'whatsapp';
  }
  if (channel === 'whatsapp') return { type: 'message', channel, to: split.to, text: split.text, unknown: split.unknown ?? false };
  const subject = split.text.match(/^ב?נושא[:\s]+(.+?)(?:[\s,.]+(?:תוכן|טקסט)[:\s]+|\s*[:\n]\s*)(.+)$/s);
  return { type: 'message', channel, to: split.to, subject: subject ? subject[1].trim() : '', text: subject ? subject[2].trim() : split.text, unknown: split.unknown ?? false };
}

const ADDRESS_TO_ASSISTANT = /^(?:(?:היי|הי|הלו|שלום|אוקיי|hey|hi|ok)[\s,]+)?(?:ג׳רוויס|גרוויס|ג'רוויס|ג׳ארוויס|ג'ארוויס|jarvis)[\s,:!.]+/i;
const HELLO = /^(?:היי|הי|הלו|שלום)[\s,!.]+(?=\S)/;
const POLITE = /^(?:בבקשה|נא|אפשר|תוכל|תוכלי|אתה יכול|את יכולה|אני רוצה)[\s,]+/;

/** מסיר ברכה, פנייה בשם ומילות נימוס מתחילת המשפט. בתוכן עצמו לא נוגעים. */
export function cleanCommand(input) {
  return String(input ?? '').normalize('NFC').replace(/[\u200e\u200f\u202a-\u202e]/g, '').trim().replace(ADDRESS_TO_ASSISTANT, '').replace(HELLO, '').replace(POLITE, '').trim();
}

/** "תראה לי את החדשות" הוא "החדשות", ו"תעדכן אותי מה קורה בעולם" הוא "מה קורה בעולם". */
const SHOW_ME = new RegExp(`^(?:(?:(?:תן|תני|תנו|תראה|תראי|הראה|הראי|תגיד|תגידי|ספר|ספרי|תספר|תספרי|תעשה|תעשי) לי|(?:הקרא|הקריאי|תקריא|תקריאי)(?: לי)?) (?:את )?|${UPDATE_ME} (?=מה ))`);

function firstMatch(rules, text, watchlist) {
  for (const [pattern, handler] of rules) {
    const match = text.match(pattern);
    const result = match && handler(match, watchlist);
    if (result) return result;
  }
  return null;
}

export function parseCommand(input, { contacts, watchlist = [] }) {
  const text = cleanCommand(input);
  if (!text) return null;
  const withContent = message(text, contacts) ?? firstMatch(VERBATIM_RULES, text);
  if (withContent) return withContent;
  const flat = text
    .replace(/\s+/g, ' ')
    .replace(/[׳’`]/g, '׳')
    .replace(/[\s,]+(?:בבקשה|תודה)[.!?]*$/, '')
    .replace(/[?!.]+$/, '')
    .replace(SHOW_ME, '')
    .trim();
  const known = firstMatch(RULES, flat, watchlist);
  if (known) return known;
  const instrument = findInstrument(flat, watchlist);
  return instrument ? { type: 'quote', ...instrument } : null;
}
