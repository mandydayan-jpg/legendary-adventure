import { folderByAlias } from '../actions/paths.js';
import { isKnownApp } from '../actions/system.js';
import { looksLikeAddress, siteByName } from '../actions/web.js';
import { findInstrument } from '../markets/names.js';
import { askedAbout, askedVolume, CATEGORY, categoryOf } from './questions.js';

/**
 * הבנת פקודות בעברית לפי כללים קבועים, בלי AI ובלי ניחושים.
 * מחזיר כוונה אחת ברורה, או null כשהמשפט לא מוכר.
 */

/** כל צורות הפועל: זכר, נקבה, עתיד ושם הפועל. הכללים שלמטה כתובים רק בצורה הראשונה. */
const VERBS = {
  פתח: 'פתחי|תפתח|תפתחי|לפתוח|open',
  הפעל: 'הפעילי|תפעיל|תפעילי|להפעיל',
  הדלק: 'הדליקי|תדליק|תדליקי|להדליק',
  היכנס: 'היכנסי|כנס|כנסי|תיכנס|תיכנסי|תכנס|תכנסי|להיכנס|עבור|עברי|תעבור|תעברי|לעבור|לך|לכי|תגלוש|תגלשי|לגלוש',
  הרץ: 'הריצי|תריץ|תריצי|להריץ',
  שים: 'שימי|תשים|תשימי|לשים',
  נגן: 'נגני|תנגן|תנגני|לנגן|השמע|השמיעי|תשמיע|תשמיעי|להשמיע',
  סגור: 'סגרי|תסגור|תסגרי|לסגור|close',
  כבה: 'כבי|תכבה|תכבי|לכבות',
  חפש: 'חפשי|תחפש|תחפשי|לחפש|מצא|מצאי|תמצא|תמצאי|למצוא',
  הוסף: 'הוסיפי|תוסיף|תוסיפי|להוסיף',
  הסר: 'הסירי|תסיר|תסירי|להסיר|הוצא|הוציאי|תוציא|תוציאי|להוציא|מחק|מחקי|תמחק|תמחקי|למחוק',
  עקוב: 'עקבי|תעקוב|תעקבי|לעקוב',
  הורד: 'הורידי|תוריד|תורידי|להוריד',
  העלה: 'העלי|תעלה|תעלי|להעלות',
  הגבר: 'הגבירי|תגביר|תגבירי|להגביר',
  הנמך: 'הנמיכי|תנמיך|תנמיכי|להנמיך|החלש|החלישי|תחליש|תחלישי|להחליש',
  השתק: 'השתיקי|תשתיק|תשתיקי|להשתיק',
  נעל: 'נעלי|תנעל|תנעלי|לנעול',
  צלם: 'צלמי|תצלם|תצלמי|לצלם',
  אתחל: 'אתחלי|תאתחל|תאתחלי|לאתחל',
  הכנס: 'הכניסי|תכניס|תכניסי|להכניס|העבר|העבירי|תעביר|תעבירי|להעביר',
  הרדם: 'הרדימי|תרדים|תרדימי|להרדים',
  צור: 'צרי|תצור|תצרי|תיצור|תיצרי|ליצור',
  סדר: 'סדרי|תסדר|תסדרי|לסדר|החזר|החזירי|תחזיר|תחזירי|להחזיר',
  רענן: 'רענני|תרענן|תרענני|לרענן',
  עצור: 'עצרי|תעצור|תעצרי|לעצור',
  בטל: 'בטלי|תבטל|תבטלי|לבטל',
  הפסק: 'הפסיקי|תפסיק|תפסיקי|להפסיק',
  מזער: 'מזערי|תמזער|תמזערי|למזער|הקטן|הקטיני|תקטין|תקטיני|להקטין',
  צא: 'צאי|תצא|תצאי|לצאת',
};
const CANONICAL = new Map(Object.entries(VERBS).flatMap(([verb, forms]) => [verb, ...forms.split('|')].map((form) => [form, verb])));
const verbOf = (word) => CANONICAL.get(word.toLowerCase());

const OPEN = '(?:פתח|הפעל)';
const SEND = '(?:שלח|שלחי|תשלח|תשלחי|לשלוח|כתוב|כתבי|תכתוב|תכתבי|לכתוב)';
const TELL = '(?:תגיד|תגידי|להגיד|תאמר|תאמרי|תודיע|תודיעי|הודע|הודיעי|להודיע|תמסור|תמסרי|למסור|תענה|תעני|לענות)';
/** "תעביר לדנה" לבד יכול להיות גם כסף או קובץ, ולכן רק עם המילה "הודעה" או "מייל". */
const PASS_ON = '(?:העבר|העבירי|תעביר|תעבירי|להעביר)';
const UPDATE = '(?:עדכן|עדכני|תעדכן|תעדכני)';
const SHOW = '(?:תן|תני|תנו|הבא|הביאי|תביא|תביאי|תראה|תראי|הראה|הראי|תגיד|תגידי|ספר|ספרי|תספר|תספרי)';
const READ = '(?:הקרא|הקריאי|תקריא|תקריאי|קרא|קראי|תקרא|תקראי|בדוק|בדקי|תבדוק|תבדקי|עשה|עשי|תעשה|תעשי)';
const WRITE_DOWN = '(?:רשום|רשמי|תרשום|תרשמי|לרשום)';
/** מילים שבקשה יכולה להתחיל בהן. לפיהן מפרידים בין שתי בקשות במשפט אחד. */
export const REQUEST_START = `(?:${[...CANONICAL.keys()].join('|')}|${SEND}|${TELL}|${SHOW}|${READ}|${WRITE_DOWN}|מה|כמה|איך|איפה|איזה)`;
const EMAIL = '(?:הודעת\\s+)?(?:מייל|אימייל|דוא"ל|דואל|email)';
const WHATSAPP = '(?:(?:הודעת\\s+|הודעה\\s+ב-?)?(?:וואטסאפ|ווטסאפ|וואטצאפ|ווטצאפ|ואטסאפ|ווצאפ|וואצאפ|whatsapp)|הודעה)';
const COMPUTER = '(?:ה?מחשב)';
const SOUND = '(?:ה?(?:שמע|ווליום|עוצמה|קול|סאונד|מוזיקה)|עוצמת ה(?:שמע|קול))';
const HANDS = '(?:ה?ידיים|ה?שליטה (?:בידיים|עם הידיים)|ה?מצלמה)';
/** גם כמו שזיהוי דיבור כותב את זה: "איי איי", "אי אי", "A.I". */
const AI = '(?:(?:ה-?\\s?)?(?:a\\.?\\s?i\\.?|איי?[ -]?איי?)|ה?בינה(?: ה?מלאכותית)?)';
const AI_SERVICE = `(?:${AI}|ג[׳'’\`]?י?מי?ניי?|gemini|קלוד|claude)`;
const CONNECT = '(?:חבר|חברי|תחבר|תחברי|לחבר|מחברים|התחבר|התחברי|תתחבר|תתחברי|להתחבר|מתחברים|הגדר|הגדירי|תגדיר|תגדירי|להגדיר|מגדירים|התקן|התקיני|תתקין|תתקיני|להתקין|מתקינים|נתק|נתקי|תנתק|תנתקי|לנתק|מנתקים)';
const ON_THE_WEB = 'ב(?:גוגל|אינטרנט|רשת|google)';
const NAME = "ג[׳'’`]?א?ר(?:וו?|ב)יס|jarvis";
const TODAY = '(?: (?:של )?היום| עכשיו| כרגע| הבוקר| הערב| הלילה)?';
const WHATS_NEW = `(?:מה|יש(?: משהו)?) (?:חדש|קורה|קרה|היה|הולך)${TODAY}`;
const BIG = 'ה?(?:כי )?(?:חשוב|גדול|מעניי[ןנ]|ח[םמ]|בולט|מרכזי|ראשי|אחרו[ןנ])(?:ה|ת|ים|ות)?(?: ביותר)?';
const UPDATE_ME = `${UPDATE} אותי`;
const MARKETS = '(?:ה?(?:שווקים|שוק|בורסה|מניות|מדדים)|וול סטריט)';
const MOVED = '(?:עלה|עלתה|עלו|ירד|ירדה|ירדו|עולה|עולות|עולים|יורד|יורדת|יורדות|יורדים|התחזק|התחזקה|נחלש|נחלשה)';
const STOCK = '(?:מניית |ה?מניה (?:של )?)?';
const WATCHLIST = '(?:רשימת )?ה?(?:מעקב|מניות|רשימה)(?: שלי)?';

const rule = (source, handler) => [new RegExp(`^(?:${source})$`, 'is'), handler];
const intent = (type, extra = {}) => () => ({ type, ...extra });
const act = (action, params = {}) => () => ({ type: 'action', action, params });

/** "ברכה ליום הולדת" הוא בקשה לנסח, ולא הטקסט עצמו. */
export const TO_COMPOSE = /^(?:ברכה|ברכת|איחול|איחולי|הזמנה|התנצלות|שיר|בדיחה|מכתב|פוסט|סיכום|תקציר|תשובה|משהו)(?=\s|$)/;

const note = (text) => ({ type: 'action', action: 'create_note', params: { text: text.trim() } });

/** פקודות עם תוכן חופשי. נבדקות על הטקסט המקורי, כדי שאף תו בתוכן לא ישתנה. */
const VERBATIM_RULES = [
  rule('(?:הרץ|הריצי|תריץ|תריצי|להריץ)\\s+(?:את\\s+)?ה?פקודה(?:\\s*:|\\s)\\s*(.+)', (m) => ({ type: 'action', action: 'run_command', params: { command: m[1].trim() } })),
  rule(`(?:(?:${WRITE_DOWN}|כתוב|כתבי|תכתוב|תכתבי|שמור|שמרי|תשמור|תשמרי|צור|הוסף|תוסיף|תוסיפי|עשה|עשי|תעשה|תעשי|הכן|הכיני|תכין|תכיני)\\s+(?:(?:לי|לעצמי)\\s+)?ב?)?(?:פתק|פתקית)(?:\\s+חדשה?)?(?:\\s*[:\\-–,]|\\s)\\s*(.+)`, (m) => note(m[1])),
  rule(`${WRITE_DOWN}(?:\\s+(?:לי|לעצמי))?\\s*[:\\-–]\\s*(.+)`, (m) => note(m[1])),
  // "תרשום לי לקנות חלב", "תרשום שאני צריך חלב".
  rule(`${WRITE_DOWN}\\s+(?:לי|לעצמי)\\s+(?!את\\s)(.+)`, (m) => (TO_COMPOSE.test(m[1]) ? null : note(m[1].replace(CONJUNCTION, '$1')))),
  rule(`(?:${WRITE_DOWN}|(?:שמור|שמרי|תשמור|תשמרי|לשמור)|(?:כתוב|כתבי|תכתוב|תכתבי|לכתוב)(?=\\s+ל(?:י|עצמי)\\s))(?:\\s+(?:לי|לעצמי))?\\s+(ש.+)`, (m) => (CONJUNCTION.test(m[1]) ? note(m[1].replace(CONJUNCTION, '$1')) : null)),
];

const RULES = [
  // עצירה ואישור. קודמים לכל השאר, כדי שעצירה תמיד תעבוד.
  rule('(?:עצור|בטל)(?: (?:את )?(?:הכול|הכל|זה|זאת|ה?פעולה|ה?הודעה|ה?מייל|ה?שליחה|ה?בקשה))?|ביטול|stop|אל תשלחי?(?: (?:את )?(?:זה|זאת|ה?הודעה|ה?מייל))?|אל תעש[הי] (?:את )?(?:זה|כלום)|(?:(?:עזוב|עזבי|תעזוב|תעזבי|לא חשוב|לא משנה|שכח מזה|תשכח מזה|תשכחי מזה)[ ,]*)+', intent('stop', { cancel: true })),
  rule('(?:(?:שקט|שתוק|שתקי|תשתוק|תשתקי|די|מספיק)[ ,]*)+|הפסק(?: עם זה)?|(?:הפסק|עצור) (?:לדבר|להקריא|את ההקראה)', intent('stop', { cancel: false })),
  rule('כן|אשר|אשרי|תאשר|תאשרי|מאשר|מאשרת|אני מאשר|אני מאשרת|אישור|מאושר', intent('approveBySpeech')),

  // תדריך
  rule('wake up.*|daddy.?s home.*|התעורר|התעוררי|תתעורר|תתעוררי|קום|קומי|תקום|תקומי|הגעתי(?: הביתה)?|חזרתי(?: הביתה)?|אני בבית', intent('briefing')),
  rule(`בוקר טוב|צהריים טובים|ערב טוב|תדריך(?: (?:בוקר|ערב|יומי))?|${UPDATE_ME}|מה (?:נשמע|המצב|העניינים|שלומך)${TODAY}|${WHATS_NEW}|סיכום(?: היום)?|עדכון`, intent('briefing')),
  rule('עזרה|פקודות|help|תעזור לי|תעזרי לי|מה (?:את|אתה) (?:יודע|יודעת|יכול|יכולה) לעשות(?: בשבילי)?|מה (?:אפשר|אני יכול|אני יכולה) (?:לבקש|לעשות|להגיד)(?: ממך| לך)?|איך (?:זה עובד|משתמשים .+)|מי (?:אתה|את)|(?:תגיד לי )?על עצמך', intent('help')),
  rule(`(?:(?:היי|הי|הלו|שלום)(?: ${NAME})?|${NAME})`, intent('greeting')),
  rule('תודה(?: רבה)?(?: לך)?', intent('thanks')),
  rule('לילה טוב|להתראות|ביי(?: ביי)?', (m) => ({ type: 'farewell', night: m[0] === 'לילה טוב' })),
  rule(`רענן|(?:רענן|${UPDATE}) (?:את )?(?:החדשות|הנתונים|השווקים|המחירים|המסך|הכול|הכל)`, intent('refresh')),

  // המסך והידיים
  rule(`(?:הפעל|הדלק) (?:את )?${HANDS}|שליטה (?:בידיים|עם הידיים)`, intent('screen', { what: 'handsOn' })),
  rule(`כבה (?:את )?${HANDS}`, intent('screen', { what: 'handsOff' })),
  rule('הדרכה|הדרכת (?:ה)?ידיים|(?:איך|(?:תלמד|תלמדי|למד|למדי|תראה|תראי|הראה|הראי) (?:אותי|לי)(?: איך)?) (?:מזיזים|להזיז|תופסים|לתפוס|לשלוט|שולטים)(?: .*)?', intent('screen', { what: 'handsTutorial' })),
  rule('סדר (?:את |ב)?(?:ה?מסך|ה?פאנלים|ה?לוח)(?: למקום)?', intent('screen', { what: 'tidy' })),
  // החלון של התוכנה עצמה.
  rule(`מזער (?:את )?(?:עצמך|ה?חלון(?: שלך)?|${NAME})|(?:התמזער|תתמזער)י?`, intent('screen', { what: 'minimize' })),
  rule(`(?:סגור|כבה) (?:את )?(?:עצמך|ה?(?:תוכנה|מערכת)(?: שלך| הזו| הזאת)?|${NAME})|צא מה(?:תוכנה|מערכת)|(?:היסגר|תיסגר)י?`, intent('screen', { what: 'exit' })),
  // החיבור עצמו נעשה בהגדרות, כי רק שם מדביקים מפתח.
  rule(`(?:איך )?${CONNECT} (?:(?:לי|אותך|אותי|עכשיו|כבר|גם) )*(?:את (?:עצמך|ה?מערכת|${NAME}) )?(?:את |ל-?)?${AI_SERVICE}(?: (?:שלך|כאן|פה|ל(?:מחשב|מערכת)|ל-?(?:${NAME})))?|(?:חיבור|הגדרות|הגדרת|מפתח)(?: של)? (?:ל-?)?${AI_SERVICE}`, intent('ai')),
  rule(`(?:הפעל|הדלק|כבה) (?:את )?${AI}(?: שלך)?|(?:(?:האם|למה) )?${AI} (?:לא )?(?:מחובר|פעיל|פועל|עובד)ת?|מה (?:מצב|המצב של) ${AI}|יש (?:לך|כאן|פה) ${AI}`, intent('ai')),

  // שעה ותאריך
  rule('מה השעה(?: (?:עכשיו|אצלנו|אצלי|פה|כאן))*', intent('time')),
  rule('מה (?:התאריך(?: היום)?|היום(?: בשבוע)?)|ב?איזה (?:יום|תאריך)(?: היום| זה| אנחנו)*', intent('date')),

  // המחשב עצמו
  rule(`(?:כבה|סגור) (?:את )?${COMPUTER}`, act('power', { mode: 'shutdown' })),
  rule(`(?:הפעל|הדלק) (?:את ${COMPUTER} )?מחדש(?: את ${COMPUTER})?|אתחל(?: את)? ?${COMPUTER}?|(?:אתחול|ריסטרט|הפעלה מחדש)(?: (?:של )?ל?${COMPUTER})?`, act('power', { mode: 'restart' })),
  rule(`(?:מצב )?שינה|הכנס (?:את )?${COMPUTER} ל(?:מצב )?שינה|הרדם (?:את )?${COMPUTER}`, act('power', { mode: 'sleep' })),
  rule('(?:בטל|עצור) (?:את )?ה?כיבוי', act('cancel_power')),
  rule(`נעל(?: (?:את )?(?:${COMPUTER}|ה?מסך))?|נעילה`, act('lock_screen')),
  rule('צלם (?:את )?ה?מסך|(?:(?:קח|קחי|תיקח|תיקחי|לקחת) )?צילום (?:של )?ה?מסך|screenshot', act('screenshot')),
  rule(`הגבר(?: (?:את )?${SOUND})?|העלה (?:את )?${SOUND}`, act('volume', { direction: 'up' })),
  rule(`הנמך(?: (?:את )?${SOUND})?|הורד (?:את )?${SOUND}`, act('volume', { direction: 'down' })),
  rule(`השתק(?: (?:את )?(?:${SOUND}|${COMPUTER}))?|בטל השתקה|(?:שים|הכנס) (?:על |ל)(?:מצב )?(?:השתק|השתקה|שקט)`, act('volume', { direction: 'mute' })),
  rule(`(?:מה )?ה?(?:מצב|סטטוס)(?: של)? ב?${COMPUTER}|${WHATS_NEW} (?:במחשב|עם המחשב)|כמה (?:מקום|שטח|זיכרון)(?: (?:פנוי|יש|נשאר|עוד|לי|ב?${COMPUTER}|בדיסק))*`, intent('system')),

  rule('(?:תזכיר|תזכירי|הזכר|להזכיר) לי .+|(?:(?:הוסף|צור|קבע|קבעי|תקבע|תקבעי|שים) )?תזכורת(?: .+)?', intent('noReminders')),

  // תיקיות וקבצים
  rule('(?:צור|פתח) תיקי(?:י)?ה חדשה(?: בשם)? (.+?)(?: ב-?(שולחן העבודה|מסמכים|הורדות|תמונות))?|צור תיקי(?:י)?ה(?: בשם)? (.+?)(?: ב-?(שולחן העבודה|מסמכים|הורדות|תמונות))?', (m) => ({
    type: 'action', action: 'create_folder', params: { name: (m[1] ?? m[3]).trim(), folder: m[2] ?? m[4] ?? 'שולחן העבודה' },
  })),
  rule(`(?:חפש|${OPEN}|איפה)(?: (?:נמצא|שמור|יש))? (?:לי )?(?:את )?ה?(?:קובץ|מסמך|קבצים)(?: בשם| של| שנקרא)? (.+)|(?:יש )?(?:לי )?(?:את )?ה?(?:קובץ|מסמך|קבצים) (?:בשם|שנקרא|של) (.+)|איפה שמרתי (?:את )?(.+)`, (m) => ({ type: 'files', query: firstGroup(m).trim() })),
  // ליד כל קובץ שנמצא יש כפתור "לסל המיחזור". הכפתור, ולא המשפט, קובע איזה קובץ נמחק.
  rule('הסר (?:את )?ה?(?:קובץ|מסמך)(?: בשם| של| שנקרא)? (.+)', (m) => ({ type: 'files', query: m[1].trim(), remove: true, open: true })),
  rule('חפש ב(?:מחשב|קבצים) (?:את )?(.+)', (m) => ({ type: 'files', query: m[1].trim() })),
  rule(`${OPEN} (?:את )?(?:ה?תיקיי?ה|ה?תיקיית|ספריית)(?: של)? (.+)`, (m) => folder(m[1])),

  // שווקים. לפני החדשות, כי "מה קורה בבורסה" הוא בקשה למחירים.
  rule(`(?:(?:מה |איך )?(?:ה?מצב (?:של |ב)?|(?:קורה|חדש)${TODAY} (?:עם |ב)|עם |ע(?:ושה|ושים|ושות|שה|שתה|שו) |נ(?:סגר|פתח)(?:ה|ו)? )?)?${MARKETS}${TODAY}`, intent('markets')),
  rule(`(?:האם )?${MARKETS} ${MOVED}(?: או ${MOVED})?${TODAY}|(?:כמה|איך) ${MOVED} ${MARKETS}${TODAY}`, intent('markets')),

  // חדשות
  rule(`(?:מה |יש )?ה?(?:חדשות|כותרות)(?: ${BIG})?${TODAY}|(?:${WHATS_NEW}|מה(?: יש)?) בחדשות${TODAY}|(?:${WHATS_NEW}|(?:מה )?ה?חדשות) (?:ב|מה)?(?:ארץ ו(?:ב|מה)?עולם|עולם ו(?:ב|מה)?ארץ)${TODAY}`, intent('news', { category: null })),
  rule(`(?:מה )?ה?חדשות (?:על )?(?:ה|ב|מ)?(${CATEGORY})${TODAY}|${WHATS_NEW} (?:בעולם |בתחום )?(${CATEGORY})${TODAY}`, (m) => news(m[1] ?? m[2])),
  // "מה הדבר הכי חשוב שקרה היום בכלכלה", "מה הסיפור הכי גדול".
  rule(`מה (?:ה(?:סיפור|כתבה|כותרת|ידיעה|חדשה) ${BIG}(?: ש(?:קרה|קורה|היה))?${TODAY}|(?:הדבר(?:ים)? )?${BIG}(?: ש(?:קרה|קרו|קורה|קורים|היה|היו)${TODAY}| היום| עכשיו| הבוקר| הערב|(?= בחדשות)))(?: בחדשות| (${CATEGORY}))?${TODAY}`, (m) => news(m[1])),
  rule(`(?:(?:חפש|יש|מה|איזה|אילו) )?ה?(?:חדשות|כתבות|כתבה|ידיעות|ידיעה|עדכונים|עדכון)(?: ${BIG})? (?:על|בנושא|לגבי) (.+?)${TODAY}|${WHATS_NEW} (?:על|עם|לגבי|אצל) (.+?)${TODAY}|מה (?:אומרים|אמרו|כותבים|כתבו|כתוב|נכתב|מדווחים|דיווחו|פורסם|יש)(?: בחדשות)? (?:על|לגבי) (.+?)${TODAY}|יש (?:משהו|מידע) (?:על|לגבי) (.+?)(?: בחדשות)?${TODAY}|מה הסיפור (?:עם|של) (.+?)${TODAY}|מה קרה ל-?(?!(?:ך|י|ו|ה|נו|כם|הם)(?: |$))(.+?)${TODAY}|מה (המצב ה(?!יום|ערב|בוקר)[א-ת]{3,}(?: ב.+?)?)${TODAY}|${UPDATE_ME} (?:על|בנושא|לגבי) (.+?)${TODAY}`, topic),
  rule(`${OPEN} (?:את )?(?:ה?(?:כתבה|ידיעה|סיפור|כותרת) (?:מספר )?ה?|ה)(ראשונה|ראשון|שנייה|שניה|שני|שלישית|שלישי|רביעית|רביעי|חמישית|חמישי|[1-5])`, (m) => ({ type: 'openStory', index: ordinal(m[1]) })),

  // מניות ומטבעות
  rule(`(?:הוסף|שים|הכנס) (?:את )?${STOCK}(.+?) [לב]${WATCHLIST}|הוסף ל${WATCHLIST} (?:את )?${STOCK}(.+)|עקוב (?:אחרי|אחר) ${STOCK}(.+)`, (m) => ({ type: 'watch', op: 'add', query: firstGroup(m).trim() })),
  rule(`הוסף (?:את )?${STOCK}(.+)`, (m, watchlist) => (findInstrument(m[1], watchlist) ? { type: 'watch', op: 'add', query: m[1].trim() } : null)),
  rule(`(?:הסר|הורד) (?:את )?${STOCK}(.+?) מ${WATCHLIST}|(?:הסר|הורד) מ${WATCHLIST} (?:את )?${STOCK}(.+)|הפסק לעקוב (?:אחרי|אחר) ${STOCK}(.+)`, (m) => ({ type: 'watch', op: 'remove', query: firstGroup(m).trim() })),
  rule(`(?:האם )?${STOCK}(.+?) ${MOVED}(?: או ${MOVED})?${TODAY}|כמה ${MOVED} ${STOCK}(.+?)${TODAY}`, quote),
  rule(`(?:(?:מה|כמה) )?ה?(?:מחיר|שער|שווי)(?: של)? ${STOCK}(.+?)${TODAY}|(?:מה (?:מצב|עם) )?(?:מניית|ה?מניה של) (.+?)${TODAY}|(?:(?:על |ב)?כמה (?:עולה|שווה|נסחרת?|עומדת?)|מה (?:מצב|עם))${TODAY} ${STOCK}(.+?)${TODAY}|(?:מה|כמה|איך) ([א-ת].*?)${TODAY}`, quote),

  // אותן שאלות בכל סדר מילים.
  rule('(.+)', (m, watchlist) => askedAbout(m[1], watchlist)),
  rule('(.+)', (m) => {
    const direction = askedVolume(m[1], verbOf);
    return direction ? { type: 'action', action: 'volume', params: { direction } } : null;
  }),

  // נושא חופשי. אחרון, כי כל מה שלמעלה מדויק יותר.
  rule(`(?:מה (?:יש לך |אתה יודע |את יודעת |ידוע |אפשר )?)?(?:(?:לספר|להגיד|לומר) (?:לי )?|חפש )?(?:משהו |מידע |פרטים )?על (.+?)${TODAY}|מה (?:נסגר )?עם (?!(?:זה|זאת|אלה)$)(.+?)${TODAY}`, (m) => ({ ...topic(m), open: true })),
  rule(`(?:מה )?ה?חדשות (?:ב-)?(.+?)${TODAY}|(?:${WHATS_NEW}|מה ה?מצב) ב-?(.+?)${TODAY}`, topic),

  // אינטרנט
  rule('חפש ביוטיוב (?:את )?(.+)|(?:חפש|שים|נגן) (?:את )?(.+) ביוטיוב', (m) => ({ type: 'action', action: 'open_url', params: { url: `https://www.youtube.com/results?search_query=${encodeURIComponent(firstGroup(m).trim())}` } })),
  rule(`חפש (?!${ON_THE_WEB}$)(?:${ON_THE_WEB} )?(?:את |על )?(.+?)(?: ${ON_THE_WEB})?|(?:גגל|תגגל|גוגל) (.+)`, (m) => ({ type: 'action', action: 'web_search', params: { query: firstGroup(m).trim() } })),
  rule(`${OPEN} (?:את )?ה?אתר(?: של| ה)? ?(.+)`, (m) => site(m[1])),
  rule('היכנס ל-?(.+)', (m) => knownSite(m[1])),
  rule('(?:העלה|הדלק|הרץ) (?:את )?(.+)', (m) => (isKnownApp(plainName(m[1])) ? openAnything(m[1]) : knownSite(m[1]))),
  rule(`${OPEN} (?:את )?ה?(?:תוכנה|תוכנת|אפליקציה|אפליקציית)(?: של)? (.+)`, (m) => ({ type: 'action', action: 'open_app', params: { name: plainName(m[1]) } })),
  rule(`${OPEN} (?:את )?(.+)`, (m) => openAnything(m[1])),
  rule('סגור (?!(?:את )?כל |את$)(?:את )?(?:ה?תוכנה |תוכנת |ה?אפליקציה |אפליקציית )?(.+)', (m) => ({ type: 'action', action: 'close_app', params: { name: plainName(m[1]) } })),
];

function ordinal(word) {
  if (/^\d$/.test(word)) return Number(word) - 1;
  return ['ראשונ|ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי'].findIndex((stem) => new RegExp(`^(?:${stem})`).test(word));
}

/** מילים שלא משנות את הבקשה כשהן בסוף: "עצור רגע", "בוקר טוב ג׳רוויס". */
// "תסגור את ג׳רוויס": השם הוא חלק מהבקשה, ולא פנייה.
const NAME_AT_END = new RegExp(`(?<! את)[\\s,]+(?:${NAME})$`, 'i');
const TAIL = new RegExp(`(?:[\\s,]+(?:${NAME}|אחי|אח שלי|גבר|נשמה|חביבי|אם אפשר|בבקשה|תודה|רגע|שנייה|קצת|עוד|שוב|מהר|מיד|עכשיו|כבר|לי))+$`, 'i');
const trimmed = (text) => text.trim().replace(/[.!?]+$/, '');
const plainName = (text) => trimmed(text).replace(TAIL, '');

function folder(name) {
  const clean = plainName(name);
  return folderByAlias(clean) ? { type: 'action', action: 'open_folder', params: { path: clean } } : { type: 'files', query: clean, kind: 'folder' };
}

/** אתר לפי שם מוכר או כתובת מלאה. null כשהכתובת לא ידועה. */
function knownSite(name) {
  const clean = plainName(name).replace(/^(?:של |ה?אתר (?:של )?)/, '');
  const url = siteByName(clean) ?? (looksLikeAddress(clean) ? clean : null);
  return url && { type: 'action', action: 'open_url', params: { url } };
}

const site = (name) => knownSite(name) ?? { type: 'unknownSite', name: plainName(name).replace(/^של /, '') };

function openAnything(name) {
  const clean = plainName(name);
  if (looksLikeAddress(clean)) return { type: 'action', action: 'open_url', params: { url: clean } };
  const mine = clean.replace(/ שלי$/, '');
  if (folderByAlias(mine)) return { type: 'action', action: 'open_folder', params: { path: mine } };
  if (isKnownApp(mine)) return { type: 'action', action: 'open_app', params: { name: mine } };
  return knownSite(mine) ?? { type: 'action', action: 'open_app', params: { name: clean } };
}

const firstGroup = (match) => match.slice(1).find(Boolean);

function news(word) {
  return { type: 'news', category: word ? categoryOf(word) ?? categoryOf(`ה${word}`) ?? null : null };
}

function topic(match) {
  return { type: 'newsTopic', query: firstGroup(match).trim() };
}

function quote(match, watchlist) {
  const instrument = findInstrument(trimmed(firstGroup(match)), watchlist);
  return instrument ? { type: 'quote', ...instrument } : null;
}

// "שאני מאחר" הוא "אני מאחר". רק מילים שבהן האות ש היא בוודאות מילת קישור.
const CONJUNCTION = /^ש(אני|אנחנו|צריך|צריכה|צריכים|חייב|חייבת|הוא|היא|הם|הן|זה|יש|אין|לא|כבר|עוד|עדיין|מחר|עכשיו|אולי|אם|אגיע|אתקשר|אחזור|אהיה|נפגש|ניפגש|נדבר|נתראה|ה(?!ות|יי?ה|הה)[א-ת]{2,})(?=\s|$)/;
/** "שלח הודעה לאמא ותגיד לה שאני בדרך", "שלח לאמא את זה: אני בדרך". התוכן הוא רק מה שבא אחרי. */
const RELAY = /^\s+(?:ו(?:תגיד|תגידי|תכתוב|תכתבי|תאמר|תאמרי|תודיע|תודיעי)\s+ל(?:ו|ה|הם|הן)(?=[\s:,])|את\s+(?:זה|(?:ה?הודעה|ה?טקסט)(?:\s+הבאה?)?)(?=\s*:))/;

function cleanMessage(text) {
  const content = text.replace(/^[\s:,\-–]+/, '').replace(/^["“](.*)["”]$/s, '$1').replace(CONJUNCTION, '$1').trim();
  return /^[?!.]*$/.test(content) ? '' : content;
}

/** מפריד בין הנמען לבין כל מה שאחריו. נמען מזוהה רק מול אנשי הקשר, או כמספר או כתובת מלאים. */
function splitRecipient(text, contacts) {
  const direct = text.match(/^([^\s@,:]+@[^\s@,:]+\.[a-z]{2,}|\+?\d[\d\-().]{6,}\d|\+?\d{2,4}(?: \d{2,4}){2,3})(?=[\s:,]|$)/i);
  if (direct) return { to: direct[1], rest: text.slice(direct[1].length), unknown: false };
  const words = [...text.matchAll(/[^\s:,?!]+/g)];
  for (let count = Math.min(words.length, 5); count > 0; count -= 1) {
    const end = words[count - 1].index + words[count - 1][0].length;
    const name = text.slice(0, end);
    if (/[:,]/.test(name)) continue;
    if (contacts.find(name).length) return { to: name, rest: text.slice(end), unknown: false };
  }
  // בלי איש קשר מתאים: מה שלפני הנקודתיים, או המילה הראשונה, הוא כנראה השם, והמסך יבקש להשלים.
  const end = text.includes(':') ? text.indexOf(':') : (words[0]?.index ?? 0) + (words[0]?.[0].length ?? 0);
  const name = text.slice(0, end).trim();
  // "שלח לה" בלי שם: שואלים למי.
  return { to: /^(?:ו|ה|הם|הן)$/.test(name) ? '' : name, rest: text.slice(end), unknown: true };
}

const OTHER_CHANNEL = "(?:טלגרם|סיגנל|אינסטגרם|פייסבוק|מסנג[׳'’]?ר|לינקדאין|סמס|sms|telegram|signal)";
const SENDS_IN_OTHER_CHANNEL = new RegExp(`^${SEND}\\s+(?:לי\\s+)?(?:הודעת\\s+|הודעה\\s+ב-?|ב-?)?${OTHER_CHANNEL}(?:\\s|$)`, 'i');

/** מה שאי אפשר לשלוח. בלי הבדיקה הזו המילים האלה היו נכנסות לתוכן ההודעה. */
function sendLimit(rest, contacts) {
  if (new RegExp(`^\\s+ב-?${OTHER_CHANNEL}(?=[\\s:,]|$)`, 'i').test(rest)) return 'channel';
  // "לדנה ולאמא שאני מאחר"
  const another = rest.match(/^(?:\s*,\s*(?=ל)|\s+ו(?:גם\s+)?)(?:אל\s+|ל-?)?([^\s:,]+)(\s*:)?\s*(\S*)/);
  if (another && (contacts.find(another[1]).length || /^\+?\d[\d-]{6,}$|@/.test(another[1]) || another[2] || CONJUNCTION.test(another[3]))) return 'several';
  if (/^\s+(?:את\s+(?:זה|זאת)|(?:את\s+ה?)?(?:קובץ|מסמך|תמונה|תמונות|צילום\s+ה?מסך|סרטון|קישור|לינק|כתבה))(?=[\s.!?]|$)/.test(rest)) return 'file';
  return null;
}

function message(text, contacts) {
  if (SENDS_IN_OTHER_CHANNEL.test(text)) return { type: 'sendLimit', reason: 'channel' };
  // "לשלוח הודעה", "מייל חדש"
  const blank = text.match(new RegExp(`^(?:${SEND}\\s+(?:(${EMAIL})|${WHATSAPP})(?:\\s+חדשה?)?|(?:(${EMAIL})|${WHATSAPP})\\s+חדשה?)[.!]*$`, 'i'));
  if (blank) return { type: 'message', channel: blank[1] ?? blank[2] ? 'email' : 'whatsapp', to: '', text: '', unknown: true };

  // "שלח הודעה לדנה ..." או "הודעה לדנה: ...", "שלח לדנה הודעה ...", ו"תגיד לדנה ש...".
  const start = text.match(new RegExp(`^((?:${SEND}|${PASS_ON})\\s+(?:לי\\s+)?)?(?:(${EMAIL})|(${WHATSAPP}))\\s+(?:חדשה?\\s+)?(?:אל\\s+|ל-?\\s?)(.+)$`, 'is'));
  // "שלח לי" ו"תגיד לי" הם לא שליחה לאדם אחר.
  if (!start && new RegExp(`^(?:${SEND}|${TELL})\\s+לי(?:\\s|$)`, 'i').test(text)) return null;
  const middle = text.match(new RegExp(`^(?:${SEND}|${TELL}|${PASS_ON})\\s+(?:אל\\s+|ל-?)(.+?)\\s+ב?(?:(${EMAIL})|(${WHATSAPP}))((?:[\\s:,].*)?)$`, 'is'));
  const plain = text.match(new RegExp(`^(?:(?:${SEND}|${TELL})\\s+(?:אל\\s+|ל-?)|${UPDATE}\\s+את\\s+)(.+)$`, 'is'));
  let channel;
  let split;
  if (start) {
    split = splitRecipient(start[4].trim(), contacts);
    if (split.unknown && !start[1]) return null; // "הודעה לעיתונות" היא לא בקשה לשלוח
    channel = start[2] ? 'email' : 'whatsapp';
  } else if (middle && (contacts.find(middle[1]).length || splitRecipient(middle[1], contacts).rest === '')) {
    split = { ...splitRecipient(middle[1], contacts), rest: middle[4] };
    channel = middle[2] ? 'email' : 'whatsapp';
  } else if (plain) {
    split = splitRecipient(plain[1].trim(), contacts);
    // "כתוב לחברה שיר" ו"תגיד למה" הם לא הודעות, אבל "שלח ליוסי" הוא הודעה גם כשיוסי לא באנשי הקשר.
    if (split.unknown && !/^(?:ת|ל)?שלח/.test(text)) return null;
    channel = split.to.includes('@') ? 'email' : 'whatsapp';
  } else {
    return null;
  }
  // "שלח הודעה לדנה בוואטסאפ ..." - שם הערוץ בא אחרי הנמען.
  const late = split.rest.match(new RegExp(`^\\s+ב(?:(${EMAIL})|${WHATSAPP})(?=[\\s:,]|$)`, 'i'));
  if (late) {
    channel = late[1] ? 'email' : 'whatsapp';
    split.rest = split.rest.slice(late[0].length);
  }
  split.rest = split.rest.replace(RELAY, '');
  const limit = sendLimit(split.rest, contacts);
  if (limit) return { type: 'sendLimit', reason: limit };
  const content = cleanMessage(split.rest);
  if (channel === 'whatsapp') return { type: 'message', channel, to: split.to, text: content, unknown: split.unknown };
  const subject = content.match(/^ב?נושא[:\s]+(.+?)(?:[\s,.]+(?:תוכן|טקסט)[:\s]+|\s*[:\n]\s*)(.+)$/s);
  return { type: 'message', channel, to: split.to, subject: subject ? subject[1].trim() : '', text: subject ? subject[2].trim() : content, unknown: split.unknown };
}

/** פנייה, ברכה ונימוס בתחילת המשפט: "היי ג׳רוויס, אפשר בבקשה", "אני רוצה ש". */
const LEAD = new RegExp(`^(?:${[
  `(?:${NAME})[\\s,:!.]+`,
  '(?:היי|הי|הלו|שלום|אוקיי|hey|hi|ok)[\\s,!.]+(?=\\S)',
  '(?:(?:האם )?(?:אפשר|תוכל|תוכלי|אתה יכול|את יכולה)|בבקשה|נא|אני (?:רוצה|צריך|צריכה|מבקש|מבקשת)|הייתי רוצה|בא לי|אשמח|יש מצב|תעשי? לי טובה|אולי|אז|טוב|נו|שמע|תשמע|תשמעי|סליחה|רק|יאללה|קדימה|סבבה|עכשיו|רגע)[\\s,]+(?:ש(?=ת)(?!תי(?:ים|יה)?(?:\\s|$)))?',
  'תגידי?(?:\\s*,\\s*|\\s+(?=(?:מה|כמה|איך|איפה|מתי|יש|איזה|האם)\\s))',
  'ו(?=(?:מה|כמה|איך|איפה|יש|איזה)\\s)',
].join('|')})+`, 'i');
/** "תשלח בבקשה הודעה". רק מיד אחרי הפועל, כדי לא לגעת בתוכן. */
const PLEASE = /^((?!פתק)[^\s:,]+(?:\s+לי)?)[\s,]+(?:בבקשה|נא)(?=[\s,:])[\s,]*/;

/** מסיר פנייה ומילות נימוס מתחילת המשפט. בתוכן עצמו לא נוגעים. */
export function cleanCommand(input) {
  return String(input ?? '').normalize('NFC').replace(/[\u200e\u200f\u202a-\u202e]/g, '').trim().replace(LEAD, '').replace(PLEASE, '$1 ').trim();
}

/** "תראה לי את החדשות" הוא "החדשות", ו"תעדכן אותי מה קורה בעולם" הוא "מה קורה בעולם". */
const SHOW_ME = new RegExp(`^(?:(?:${SHOW} לי|${READ}(?: לי)?|לשמוע|לדעת|לראות|לקרוא|לקבל|לבדוק)(?: (?:קצת|רגע|שוב))* (?:את )?|${UPDATE_ME} (?=(?:מה|כמה|איך|בחדשות)(?: |$)))`);

/** "תפתחי לי רגע את כרום" הוא "פתח את כרום". */
function canonical(text) {
  const [first] = text.split(' ', 1);
  const verb = verbOf(first);
  return verb ? verb + text.slice(first.length).replace(/^(?: (?:לי|לנו|(?:קצת|רגע|שנייה|שוב|עוד|עכשיו)(?= את |$)))+(?= |$)/, '') : text;
}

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
    .replace(/[?!.]+$/, '');
  const nameless = flat.replace(NAME_AT_END, '');
  for (const version of new Set([nameless, nameless.replace(TAIL, ''), flat])) {
    const plain = canonical(version.replace(SHOW_ME, '').trim());
    const known = firstMatch(RULES, plain, watchlist);
    if (known) return known;
    const instrument = findInstrument(plain, watchlist);
    if (instrument) return { type: 'quote', ...instrument };
    // "תראה לי את התמונות שלי", "אני צריך את וורד". השם לבדו, כמו "מוזיקה", הוא עוד לא בקשה לפתוח.
    const name = plain.replace(/^את /, '');
    if (name !== version && (folderByAlias(name.replace(/ שלי$/, '')) || isKnownApp(name) || knownSite(name))) return openAnything(name);
  }
  return null;
}
