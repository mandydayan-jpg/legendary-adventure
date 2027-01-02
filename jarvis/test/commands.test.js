import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { EXAMPLES } from '../public/js/examples.js';
import { parseCommand } from '../server/assistant/commands.js';
import { splitRequests } from '../server/assistant/several.js';
import { Contacts } from '../server/contacts.js';
import { tempDir } from './helpers.js';

function setup(t) {
  const contacts = new Contacts(path.join(tempDir(t), 'contacts.json'));
  contacts.save({ name: 'דנה כהן', phone: '0501234567', email: 'dana@example.com' });
  contacts.save({ name: 'לירון', phone: '0501234568' });
  contacts.save({ name: 'אמא', phone: '0501234569' });
  const context = { contacts, watchlist: [{ symbol: 'LUMI.TA', name: 'לאומי' }] };
  return Object.assign((text) => parseCommand(text, context), { split: (text) => splitRequests(text, context) });
}

const action = (name, params = {}) => ({ type: 'action', action: name, params });
const whatsapp = (to, text, unknown = false) => ({ type: 'message', channel: 'whatsapp', to, text, unknown });
const email = (to, subject, text, unknown = false) => ({ type: 'message', channel: 'email', to, subject, text, unknown });

test('פקודות נפוצות בעברית מובנות נכון', (t) => {
  const parse = setup(t);
  const expected = {
    'עצור הכול': { type: 'stop', cancel: true },
    'שקט': { type: 'stop', cancel: false },
    'Wake up, daddy\'s home.': { type: 'briefing' },
    'ג\'רוויס, מה חדש?': { type: 'briefing' },
    'בוקר טוב': { type: 'briefing' },
    'חדשות': { type: 'news', category: null },
    'חדשות ספורט': { type: 'news', category: 'sport' },
    'מה חדש בכלכלה?': { type: 'news', category: 'business' },
    'מה קורה בעולם': { type: 'news', category: 'world' },
    'חדשות על בנק ישראל': { type: 'newsTopic', query: 'בנק ישראל' },
    'פתח את הכתבה השנייה': { type: 'openStory', index: 1 },
    'מה מצב הבורסה': { type: 'markets' },
    'מה שער הדולר?': { type: 'quote', symbol: 'ILS=X', name: 'דולר / שקל' },
    'מה המחיר של NVDA': { type: 'quote', symbol: 'NVDA', name: 'אנבידיה' },
    'לאומי': { type: 'quote', symbol: 'LUMI.TA', name: 'לאומי' },
    'הוסף את NVDA לרשימת המעקב': { type: 'watch', op: 'add', query: 'NVDA' },
    'הסר את טסלה מהרשימה': { type: 'watch', op: 'remove', query: 'טסלה' },
    'פתח ynet': action('open_url', { url: 'https://www.ynet.co.il/' }),
    'תפתח את יוטיוב בבקשה': action('open_url', { url: 'https://www.youtube.com/' }),
    'פתח את האתר example.com': action('open_url', { url: 'example.com' }),
    'פתח אתר מומצא': { type: 'unknownSite', name: 'מומצא' },
    'פתח כרום': action('open_app', { name: 'כרום' }),
    'פתח את תיקיית ההורדות': action('open_folder', { path: 'ההורדות' }),
    'פתח תיקיית חשבוניות': { type: 'files', query: 'חשבוניות', kind: 'folder' },
    'חפש קובץ חוזה': { type: 'files', query: 'חוזה' },
    'חפש מזג אוויר בירושלים': action('web_search', { query: 'מזג אוויר בירושלים' }),
    'סגור את כרום': action('close_app', { name: 'כרום' }),
    'כבה את המחשב': action('power', { mode: 'shutdown' }),
    'סגור את המחשב': action('power', { mode: 'shutdown' }),
    'הפעל מחדש את המחשב': action('power', { mode: 'restart' }),
    'בטל כיבוי': action('cancel_power'),
    'נעל את המחשב': action('lock_screen'),
    'צלם מסך': action('screenshot'),
    'הנמך את הווליום': action('volume', { direction: 'down' }),
    'מה מצב המחשב': { type: 'system' },
    'צור תיקייה חדשה בשם חשבוניות במסמכים': action('create_folder', { name: 'חשבוניות', folder: 'מסמכים' }),
    'הפעל את הידיים': { type: 'screen', what: 'handsOn' },
    'שליטה בידיים': { type: 'screen', what: 'handsOn' },
    'כבה את המצלמה': { type: 'screen', what: 'handsOff' },
    'הדרכה': { type: 'screen', what: 'handsTutorial' },
    'איך מזיזים את הפאנלים?': { type: 'screen', what: 'handsTutorial' },
    'סדר את המסך': { type: 'screen', what: 'tidy' },
    'תמזער את החלון': { type: 'screen', what: 'minimize' },
    'תתמזער': { type: 'screen', what: 'minimize' },
    'תסגור את ג׳רוויס': { type: 'screen', what: 'exit' },
    'תכבה את עצמך': { type: 'screen', what: 'exit' },
    'צא מהתוכנה': { type: 'screen', what: 'exit' },
    'סגור מצלמה': action('close_app', { name: 'מצלמה' }),
    'תזכיר לי מחר להתקשר': { type: 'noReminders' },
    'מה השעה': { type: 'time' },
  };
  for (const [text, intent] of Object.entries(expected)) assert.deepEqual(parse(text), intent, text);
});

test('חדשות ומחירים: אותה בקשה בניסוחים שונים', (t) => {
  const parse = setup(t);
  const news = (category = null) => ({ type: 'news', category });
  const topic = (query) => ({ type: 'newsTopic', query });
  const quote = (symbol, name) => ({ type: 'quote', symbol, name });
  const dollar = quote('ILS=X', 'דולר / שקל');
  const groups = [
    [news(), ['תן לי את החדשות', 'תקריאי לי חדשות', 'מה הכותרות היום?', 'מה היה בחדשות', 'מה חדש בארץ ובעולם', 'שלום, מה בחדשות']],
    [news('israel'), ['מה קרה היום בארץ', 'חדשות מקומיות']],
    [news('world'), ['תגיד לי מה קורה בעולם', 'תעדכן אותי מה חדש בעולם']],
    [news('business'), ['מה חדש בכלכלה היום', 'מה חדש בשוק ההון']],
    [news('tech'), ['מה חדש בעולם הטכנולוגיה']],
    [news('sport'), ['חדשות על ספורט']],
    [topic('אנבידיה'), ['מה חדש על אנבידיה', 'מה חדש באנבידיה', 'חדשות אנבידיה', 'יש משהו חדש על אנבידיה?', 'מה כותבים על אנבידיה היום', 'תראה לי חדשות על אנבידיה', 'מצא כתבות על אנבידיה']],
    [topic('איראן'), ['מה קורה באיראן', 'מה המצב באיראן', 'מה קורה עם איראן', 'תעדכן אותי על איראן']],
    [topic('AI'), ['מה חדש ב-AI', 'חדשות ב-AI']],
    [topic('שוק הדירות'), ['מה קורה בשוק הדירות']],
    [{ type: 'markets' }, ['מה מצב הבורסה היום', 'איך נסגרה הבורסה', 'מה קורה בשווקים', 'מה חדש בבורסה', 'מה קורה בוול סטריט']],
    [{ type: 'watchlist' }, ['המניות שלי']],
    [dollar, ['שער הדולר', 'מה שער הדולר היום', 'מה הדולר היום', 'כמה עולה דולר']],
    [quote('NVDA', 'אנבידיה'), ['אנבידיה', 'תראה לי את אנבידיה', 'מה המחיר של אנבידיה עכשיו', 'מה מצב המניה של אנבידיה', 'איך אנבידיה היום']],
    [quote('BZ=F', 'נפט ברנט'), ['מחיר הנפט', 'כמה עולה הנפט']],
    [{ type: 'watch', op: 'add', query: 'טסלה' }, ['תוסיף את טסלה למניות שלי', 'תוסיף את טסלה', 'תעקוב אחרי מניית טסלה']],
    [{ type: 'watch', op: 'remove', query: 'טסלה' }, ['תסיר את טסלה מהמניות שלי']],
    [{ type: 'system' }, ['מה קורה במחשב', 'מה המצב במחשב']],
    [{ type: 'briefing' }, ['ספר לי מה חדש', 'מה קורה', 'מה נשמע', 'תעשה לי תדריך', 'היי, עדכן אותי']],
    [{ type: 'help' }, ['תעזור לי', 'איך משתמשים בך']],
    [{ type: 'greeting' }, ['ג׳רוויס', 'היי ג\'רוויס', 'שלום']],
    [{ type: 'thanks' }, ['תודה', 'תודה רבה ג׳רוויס']],
  ];
  for (const [intent, texts] of groups) for (const text of texts) assert.deepEqual(parse(text), intent, text);
});

test('ניסוח חופשי: נימוס, פנייה, זכר ונקבה, סדר מילים ומילות מילוי לא משנים את הבקשה', (t) => {
  const parse = setup(t);
  const news = (category = null) => ({ type: 'news', category });
  const topic = (query) => ({ type: 'newsTopic', query });
  const stop = (cancel) => ({ type: 'stop', cancel });
  const note = (text) => action('create_note', { text });
  const groups = [
    [news(), ['מה הדבר הכי חשוב שקרה היום?', 'מה הסיפור הכי גדול היום', 'מה הכי חשוב היום בחדשות', 'בא לי לשמוע חדשות', 'תקרא לי את החדשות', 'יש חדשות מעניינות?', 'תן לי את הכותרות של היום', 'מה קורה בעולם ובארץ']],
    [news('business'), ['תספר לי קצת מה קורה בכלכלה', 'מה הדבר הכי חשוב שקרה היום בכלכלה']],
    [news('world'), ['היי ג׳רוויס, מה הולך בעולם?', 'אפשר לשמוע מה קורה בעולם?']],
    [topic('איראן'), ['תביא לי חדשות על איראן', 'תבדוק מה חדש על איראן', 'מה הסיפור עם איראן', 'מה קרה לאיראן']],
    [topic('המצב הביטחוני'), ['מה המצב הביטחוני']],
    [{ type: 'markets' }, ['תגיד לי בבקשה מה מצב הבורסה היום', 'הבורסה עלתה היום?', 'מה עשתה הבורסה', 'כמה ירדה הבורסה היום']],
    [{ type: 'quote', symbol: 'ILS=X', name: 'דולר / שקל' }, ['אפשר לדעת כמה שווה עכשיו הדולר?', 'הדולר עלה או ירד היום?', 'על כמה עומד הדולר', 'תגיד, כמה עולה דולר?', 'כמה ירד הדולר היום']],
    [topic('הריבית'), ['מה אומרים בחדשות על הריבית', 'מה כתבו על הריבית', 'תמצא לי ידיעות על הריבית', 'יש משהו על הריבית בחדשות?']],
    [{ type: 'watch', op: 'add', query: 'טסלה' }, ['תוסיף לי את טסלה למעקב', 'תוסיפי לרשימה את טסלה', 'שים את טסלה במעקב']],
    [{ type: 'watch', op: 'remove', query: 'טסלה' }, ['תורידי את טסלה מהרשימה', 'תוריד מהרשימה את טסלה', 'תוציא את טסלה מהמעקב']],
    [action('open_url', { url: 'https://www.youtube.com/' }), ['תפתח לי בבקשה את יוטיוב', 'אני רוצה שתפתח לי את יוטיוב', 'תיכנסי ליוטיוב', 'לך לאתר של יוטיוב']],
    [action('open_app', { name: 'כרום' }), ['אתה יכול לפתוח לי רגע את כרום?', 'תפתחי כרום ג׳רוויס', 'פתח, בבקשה, את כרום', 'תפתח כרום עכשיו', 'תעלה לי את כרום', 'אני צריך את כרום']],
    [action('open_folder', { path: 'ההורדות' }), ['פתח לי את התיקייה של ההורדות', 'תפתח את ההורדות שלי', 'תראה לי את ההורדות']],
    [{ type: 'files', query: 'חוזה שכירות' }, ['תחפש לי את הקובץ חוזה שכירות', 'איפה שמור הקובץ חוזה שכירות', 'איפה שמרתי את חוזה שכירות', 'תמצא קובץ שנקרא חוזה שכירות', 'יש לי קובץ בשם חוזה שכירות?']],
    // הבקשה למחוק מציגה את מה שנמצא. איזה קובץ נמחק נקבע רק בכפתור.
    [{ type: 'files', query: 'חוזה שכירות', remove: true, open: true }, ['תמחק את הקובץ חוזה שכירות']],
    [action('web_search', { query: 'מתכון לפיצה' }), ['תחפש לי בגוגל מתכון לפיצה', 'חפשי מתכון לפיצה באינטרנט']],
    [action('volume', { direction: 'down' }), ['תנמיך קצת את הקול', 'תוריד את הווליום', 'תנמיכי עוד קצת']],
    [action('volume', { direction: 'mute' }), ['תשים על השתק']],
    [action('lock_screen'), ['תנעלי לי את המחשב', 'נעל']],
    [action('screenshot'), ['תעשי צילום של המסך', 'קח צילום מסך']],
    [action('power', { mode: 'restart' }), ['תעשה ריסטרט למחשב']],
    [{ type: 'system' }, ['כמה מקום נשאר לי במחשב?', 'כמה זיכרון יש לי פנוי']],
    [note('אני צריך לקנות חלב'), ['תרשום לי שאני צריך לקנות חלב', 'תרשום שאני צריך לקנות חלב']],
    [note('לקנות חלב'), ['תרשום לי לקנות חלב', 'רשום לי בפתק לקנות חלב', 'רשום בבקשה: לקנות חלב', 'תעשה לי פתק לקנות חלב']],
    [note('צריך לקנות חלב'), ['כתוב לי שצריך לקנות חלב', 'תשמור לי שצריך לקנות חלב']],
    [{ type: 'noReminders' }, ['תוסיף תזכורת לקנות חלב']],
    [{ type: 'briefing' }, ['בוקר טוב ג\'רוויס', 'הגעתי הביתה ג׳רוויס', 'מה המצב היום']],
    [{ type: 'refresh' }, ['תעדכן את החדשות']],
    [{ type: 'help' }, ['מה אני יכול לבקש ממך?']],
    [stop(true), ['עצור עכשיו', 'תבטל את זה', 'אל תשלח', 'בטל את ההודעה', 'עזוב, לא חשוב']],
    [stop(false), ['תפסיק לדבר', 'שקט בבקשה', 'עצור את ההקראה']],
    [{ type: 'openStory', index: 1 }, ['תפתח לי את השנייה', 'פתח את הידיעה השנייה']],
    [{ type: 'thanks' }, ['תודה רבה לך']],
    [{ type: 'farewell', night: true }, ['לילה טוב ג׳רוויס']],
    [{ type: 'farewell', night: false }, ['ביי', 'להתראות']],
  ];
  for (const [intent, texts] of groups) for (const text of texts) assert.deepEqual(parse(text), intent, text);
});

test('שאלות בכל סדר מילים, ורק כשכל מילה מוכרת', (t) => {
  const parse = setup(t);
  const quote = (symbol, name) => ({ type: 'quote', symbol, name });
  const news = (category = null) => ({ type: 'news', category });
  const groups = [
    [quote('NVDA', 'אנבידיה'), ['איך הולך לאנבידיה', 'תגיד לי בבקשה איך הולך היום לאנבידיה בבורסה', 'אנבידיה עולה או יורדת?', 'מה עושה המניה של אנבידיה היום', 'תראה לי את הגרף של אנבידיה', 'באיזה מחיר אנבידיה', 'בכמה עלתה אנבידיה היום']],
    [quote('ILS=X', 'דולר / שקל'), ['כמה זה דולר היום', 'הדולר מול השקל, איך הוא עכשיו?', 'מה מצב השקל', 'כמה שקלים זה דולר']],
    [{ type: 'markets' }, ['איך השוק מתנהג היום', 'היום בבורסה, מה המצב?', 'השווקים בירוק?', 'איך סיימה הבורסה']],
    [{ type: 'watchlist' }, ['מה מצב המניות שלי', 'איך המניות שלי היום', 'רשימת המעקב', 'תראה לי את המניות שלי']],
    [{ type: 'system' }, ['איך המחשב מרגיש', 'המחשב בסדר?', 'כמה מקום פנוי יש לי בדיסק']],
    [news(), ['מה הסיפורים הגדולים', 'איזה חדשות יש היום', 'תעשה לי סיכום של החדשות', 'הכותרות הראשיות, מה הן?', 'יש משהו חשוב שאני צריך לדעת?', 'מה קרה מאז הבוקר']],
    [news('sport'), ['יש משהו מעניין בספורט?', 'בספורט מה קורה']],
    [news('world'), ['ספרי לי על המצב בעולם', 'מה המצב בעולם']],
    [action('volume', { direction: 'down' }), ['זה חזק מדי, תנמיך', 'חזק מדי', 'תוריד טיפה את הווליום', 'יותר חלש בבקשה']],
    [action('volume', { direction: 'up' }), ['תעלה קצת את הקול', 'חלש מדי', 'חלש לי', 'קצת יותר חזק']],
  ];
  for (const [intent, texts] of groups) for (const text of texts) assert.deepEqual(parse(text), intent, text);
  const others = [
    'למה הדולר עולה', 'מה זה ביטקוין', 'כמה עלתה אנבידיה השבוע', 'מה יהיה עם הדולר מחר', 'כמה דולר יש לי', 'מה שווי השוק של אפל', 'איזה מניות עולות היום', 'הבורסה לא עלתה', 'תקנה לי מניות של אפל',
    'המחשב עובד לאט', 'המחשב נכבה לי', 'מה זה דיסק', 'אתמול בחדשות', 'מתי החדשות', 'תוריד', 'תעלה', 'אל תגביר',
    'הדולר יעלה מחר?', 'מתי נפתחת הבורסה', 'הדולר יקר מדי', 'המניות מסוכנות', 'לא שמעתי את החדשות', 'חזק', 'למה המחשב איטי', 'מה היה אתמול',
  ];
  for (const text of others) assert.equal(parse(text), null, text);
  assert.deepEqual(parse('מה יש לך לספר לי על הבחירות'), { type: 'newsTopic', query: 'הבחירות', open: true });
  assert.deepEqual(parse('מה עם הבחירות'), { type: 'newsTopic', query: 'הבחירות', open: true });
});

test('כמה בקשות במשפט אחד: מפרידים רק אחרי בקשה שמובנת במלואה', (t) => {
  const { split } = setup(t);
  const app = (name) => action('open_app', { name });
  const chrome = app('כרום');
  const site = (name) => action('open_url', { url: `https://www.${name}/` });
  const quote = (symbol, name) => ({ type: 'quote', symbol, name });
  const watch = (query) => ({ type: 'watch', op: 'add', query });
  const files = (query) => ({ type: 'files', query });
  const topic = (query) => ({ type: 'newsTopic', query });
  const rest = (text) => ({ type: 'unknownRest', text });
  const complete = {
    'תפתח כרום ותגיד לי מה השעה': [chrome, { type: 'time' }],
    'תפתח כרום, תגיד לי מה השעה ואז תנעל את המחשב': [chrome, { type: 'time' }, action('lock_screen')],
    'תפתח את כרום ואת יוטיוב': [chrome, site('youtube.com')],
    'תפתח כרום, יוטיוב ו-ynet': [chrome, site('youtube.com'), site('ynet.co.il')],
    'תפתח כרום ותשלח הודעה לדנה': [chrome, whatsapp('דנה', '')],
    'תפתח יוטיוב ותשלח לאמא שאני בדרך': [site('youtube.com'), whatsapp('אמא', 'אני בדרך')],
    'תוסיף את אפל ואת טסלה למעקב': [watch('אפל'), watch('טסלה')],
    'מה המחיר של אפל וטסלה': [quote('AAPL', 'אפל'), quote('TSLA', 'טסלה')],
    'מה חדש בכלכלה ובספורט': [{ type: 'news', category: 'business' }, { type: 'news', category: 'sport' }],
    'מה חדש בכלכלה ומה מצב הבורסה': [{ type: 'news', category: 'business' }, { type: 'markets' }],
    'מה נשמע ומה קורה': [{ type: 'briefing' }],
    'מה חדש על אנבידיה ומה המחיר שלה?': [topic('אנבידיה'), quote('NVDA', 'אנבידיה')],
    'כמה עולה אפל ומה חדש עליה': [quote('AAPL', 'אפל'), topic('אפל')],
  };
  for (const [text, intents] of Object.entries(complete)) assert.deepEqual(split(text), { intents, complete: true }, text);
  const partial = {
    'תפתח כרום ותכין לי קפה': [chrome, rest('תכין לי קפה')],
    'מה השעה ומה מזג האוויר?': [{ type: 'time' }, rest('מה מזג האוויר')],
    'מה המחיר של אפל וסמסונג': [quote('AAPL', 'אפל'), rest('סמסונג')],
    'חדשות על איראן ומה המחיר שלה': [topic('איראן'), rest('מה המחיר שלה')],
    'מה השעה ומה המחיר שלה': [{ type: 'time' }, rest('מה המחיר שלה')],
    'תצלם מסך ותשלח לדנה': [action('screenshot'), rest('תשלח לדנה')],
    'חדשות על הדולר ותגיד לי כמה הוא שווה': [topic('הדולר'), rest('תגיד לי כמה הוא שווה')],
    // ליד כל תוצאה יש כפתור פתיחה, ולכן אין כאן חלק שלא הובן.
    'תמצא את הקובץ חוזה ותפתח אותו': [files('חוזה')],
    'תמצא כתבה על איראן ותפתח לי אותה': [topic('איראן')],
  };
  for (const [text, intents] of Object.entries(partial)) assert.deepEqual(split(text), { intents, complete: false }, text);
  const whole = [
    'תשלח לאמא שאני בדרך ותפתח כרום', 'תרשום לי לקנות חלב ותפתח כרום', 'הרץ פקודה: dir, תפתח כרום', // התוכן נמשך עד הסוף
    'חפש שיר על אהבה ותקווה', 'תחפש בגוגל איך להכין לחם וכמה זמן לאפות', 'חדשות על ביבי וגנץ', 'תמצא את הקובץ תקציב והוצאות', 'צור תיקייה בשם טיול ומשפחה', // החיפוש כולל את הסוף
    'אם יורד גשם, תפתח כרום', 'תכבה את המחשב ותדליק אותו שוב', // הסוף משנה את הבקשה
    `חפש ${'א ותפתח כרום '.repeat(300)}`,
  ];
  for (const text of whole) assert.equal(split(text), null, text);
});

test('מניה מהרשימה קודמת למניה אחרת באותו שם', (t) => {
  const contacts = new Contacts(path.join(tempDir(t), 'contacts.json'));
  const parse = (text, watchlist) => parseCommand(text, { contacts, watchlist });
  assert.equal(parse('מה המחיר של טבע', []).symbol, 'TEVA');
  for (const text of ['מה המחיר של טבע', 'כמה עולה טבע', 'טבע']) assert.equal(parse(text, [{ symbol: 'TEVA.TA', name: 'טבע' }]).symbol, 'TEVA.TA', text);
});

test('הודעות: הנמען והתוכן מופרדים נכון, והתוכן לא משתנה', (t) => {
  const parse = setup(t);
  const expected = {
    'שלח הודעה לדנה אני מאחר בעשר דקות': whatsapp('דנה', 'אני מאחר בעשר דקות'),
    'שלח וואטסאפ לדנה כהן: שלום, מה שלומך?': whatsapp('דנה כהן', 'שלום, מה שלומך?'),
    'שלח ללירון שלום מה נשמע': whatsapp('לירון', 'שלום מה נשמע'),
    'תכתוב לאמא שאני בדרך': whatsapp('אמא', 'אני בדרך'),
    'שלח לאמא שבת שלום!': whatsapp('אמא', 'שבת שלום!'),
    'שלח לדנה בוואטסאפ שזה מוכן.': whatsapp('דנה', 'זה מוכן.'),
    'שלח הודעה לדנה בוואטסאפ מה קורה': whatsapp('דנה', 'מה קורה'),
    'שלח הודעה לדנה: תודה': whatsapp('דנה', 'תודה'),
    'שלח הודעה ל-050-7654321 היי': whatsapp('050-7654321', 'היי'),
    'שלח הודעה ל 052 765 4321 היי': whatsapp('052 765 4321', 'היי'),
    'שלח הודעה לדנה': whatsapp('דנה', ''),
    'שלח ליוסי שאני מאחר': whatsapp('יוסי', 'אני מאחר', true),
    'שלח מייל לדנה נושא פגישה תוכן נפגש מחר': email('דנה', 'פגישה', 'נפגש מחר'),
    'שלח מייל ל-a@b.com: שלום': email('a@b.com', '', 'שלום'),
    'תגיד לאמא שאני כבר מגיע': whatsapp('אמא', 'אני כבר מגיע'),
    'תודיעי לדנה שהפגישה נדחתה': whatsapp('דנה', 'הפגישה נדחתה'),
    'תעדכן את דנה שאני מאחר': whatsapp('דנה', 'אני מאחר'),
    'תגיד לאמא שבת שלום': whatsapp('אמא', 'שבת שלום'),
    'הודעה לאמא: אני בדרך': whatsapp('אמא', 'אני בדרך'),
    'שלחי בבקשה הודעה לאמא שאני בדרך': whatsapp('אמא', 'אני בדרך'),
    'אני רוצה שתשלח לאמא הודעה שאני בדרך': whatsapp('אמא', 'אני בדרך'),
    'תשלח הודעה לאמא ותגיד לה שאני בדרך': whatsapp('אמא', 'אני בדרך'),
    'שלח לאמא: ותגיד לה שאני בדרך': whatsapp('אמא', 'ותגיד לה שאני בדרך'),
    'שלח לדנה את ההודעה הבאה: מחר בשמונה': whatsapp('דנה', 'מחר בשמונה'),
    'שלח לאמא שהות נעימה': whatsapp('אמא', 'שהות נעימה'),
    'שלח לדנה הקובץ מוכן': whatsapp('דנה', 'הקובץ מוכן'),
    'תכתבי לדנה מייל שהחשבונית נשלחה': email('דנה', '', 'החשבונית נשלחה'),
    'תשלח לה שאני בדרך': whatsapp('', 'אני בדרך', true),
    'אני רוצה לשלוח הודעה': whatsapp('', '', true),
  };
  for (const [text, intent] of Object.entries(expected)) assert.deepEqual(parse(text), intent, text);
  assert.equal(parse('שלח הודעה לדנה: שורה 1\nשורה  2').text, 'שורה 1\nשורה  2');
});

test('מה שאי אפשר לשלוח לא נכנס לתוכן של הודעה', (t) => {
  const parse = setup(t);
  const limits = {
    channel: ['שלח לדנה בטלגרם שאני מאחר', 'תשלח הודעה בפייסבוק לדנה', 'תשלח סמס לאמא'],
    several: ['שלח לדנה ולאמא שאני מאחר', 'שלח לדנה ואמא תודה', 'שלח הודעה לדנה ולמשה: היי', 'שלח לדנה ול-0521234567 היי'],
    file: ['שלח לדנה את הקובץ חוזה', 'שלח לאמא תמונה', 'תשלח לדנה את צילום המסך', 'תשלח לדנה את זה'],
  };
  for (const [reason, texts] of Object.entries(limits)) for (const text of texts) assert.deepEqual(parse(text), { type: 'sendLimit', reason }, text);
});

test('פקודת מחשב ופתק נשארים מילה במילה', (t) => {
  const parse = setup(t);
  assert.deepEqual(parse('הרץ פקודה: dir ".\\a  b" .'), action('run_command', { command: 'dir ".\\a  b" .' }));
  assert.deepEqual(parse('הרץ פקודה echo `date`?'), action('run_command', { command: 'echo `date`?' }));
  assert.deepEqual(parse('רשום פתק: מה לקנות? תודה'), action('create_note', { text: 'מה לקנות? תודה' }));
});

test('כל דוגמה שמופיעה במסך העזרה ובמדריך היא בקשה שעובדת', (t) => {
  const parse = setup(t);
  const guide = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const rows = guide.slice(guide.indexOf('## מה אפשר לבקש'), guide.indexOf('## מה דורש אישור')).split('\n').filter((line) => line.startsWith('| ')).slice(2);
  const fromGuide = rows.flatMap((row) => row.split('|')[2].split('·')).map((example) => example.trim());
  assert.ok(fromGuide.length > 15);
  for (const example of [...EXAMPLES.flatMap(([, examples]) => examples), ...fromGuide]) {
    // "הרץ פקודה: " הוא התחלה, וההמשך נכתב על ידי מי שמבקש.
    assert.ok(parse(example.endsWith(': ') ? `${example}dir` : example), example);
  }
});

test('בקשה לחבר AI או לשאול עליו פותחת את ההגדרות שלו', (t) => {
  const parse = setup(t);
  const about = [
    'תחבר לי ai', 'תחבר לי AI', 'תחברי לי את ה-AI', 'תחבר את הAI', 'אפשר לחבר את ה AI?', 'איך מחברים AI', 'איך להתחבר ל-AI', 'אני רוצה שתחבר לי ai בבקשה', 'תחבר לי עכשיו את ה-AI', 'תחבר אותי ל-AI',
    'תחבר את עצמך ל-AI', 'תחבר את המערכת לבינה מלאכותית', 'תחבר לי AI למחשב', 'תחבר לי AI לג׳ארוויס', 'תתקין לי AI', 'תחבר לי איי איי', 'תחבר לי אי אי', 'תחבר לי A.I.', 'תחבר לי את קלוד', 'תתחבר ל-Claude', 'תחבר לי ג׳מיני', "תחבר את ג'מיני", 'תתחבר לגימני', 'מפתח של Gemini', 'חיבור ל-Gemini', "ג'רוויס תחבר לי ai", 'חיבור AI', 'הגדרות AI', 'הגדרות של ה-AI', 'מפתח AI',
    'תפעיל את ה-AI', 'תכבה את ה-AI', 'תנתק את ה-AI', 'איך מנתקים את ה-AI', 'ה-AI מחובר?', 'הבינה המלאכותית מחוברת?', 'למה ה-AI לא עובד?', 'מה המצב של ה-AI', 'יש לך AI?',
  ];
  for (const text of about) assert.deepEqual(parse(text), { type: 'ai' }, text);
  assert.deepEqual(parse.split('תחבר לי AI ותגיד לי מה השעה'), { intents: [{ type: 'ai' }, { type: 'time' }], complete: true });

  // בקשות שיש בהן AI, אבל הן לא על החיבור שלו.
  const other = {
    'חדשות על AI': { type: 'newsTopic', query: 'AI' },
    'כמה עולה AI': { type: 'quote', symbol: 'AI', name: '' },
    'חפש AI בגוגל': action('web_search', { query: 'AI' }),
    'תפתח את קלוד': action('open_url', { url: 'https://claude.ai/' }),
    'תפעיל את קלוד': action('open_url', { url: 'https://claude.ai/' }),
    "תפתח את ג'מיני": action('open_url', { url: 'https://gemini.google.com/' }),
    'רשום פתק: לחבר AI': action('create_note', { text: 'לחבר AI' }),
    'שלח לאמא: תחברי לי AI': whatsapp('אמא', 'תחברי לי AI'),
  };
  for (const [text, expected] of Object.entries(other)) assert.deepEqual(parse(text), expected, text);
  for (const text of ['אל תחבר AI', 'מה זה AI', 'תחבר את המדפסת', 'תחבר לי את הבלוטוס', 'תחבר את דנה ל-AI', 'חברת AI חדשה', 'מה מצב מניות ה-AI', 'קלוד', 'תחבר לי', 'כבה']) assert.equal(parse(text), null, text);
});

test('שלילה, שאלה או תנאי לפני בקשה: שום דבר לא מתבצע', (t) => {
  const parse = setup(t);
  const requests = [
    'תפתח כרום', 'פתח יוטיוב', 'תפתח את ההורדות', 'תסגור את כרום', 'שלח לאמא: אני בדרך', 'תגיד לאמא שאני בדרך', 'תכבה את המחשב', 'תפעיל מחדש', 'תנעל את המחשב', 'תצלם את המסך', 'תגביר',
    'תרשום לי לקנות חלב', 'תוסיף את טסלה למעקב', 'תחפש בגוגל מתכון', 'הרץ פקודה: dir', 'צור תיקייה בשם עבודה', 'תפעיל את המצלמה', 'תפתח את הכתבה הראשונה', 'תפתח כרום ותנעל את המחשב',
  ];
  for (const request of requests) {
    assert.ok(parse(request) || parse.split(request), request);
    for (const start of ['אל', 'לא', 'בבקשה אל', 'רק אל', 'אני לא רוצה ש', 'למה', 'מתי', 'אם', 'מישהו']) {
      const text = `${start}${start.endsWith('ש') ? '' : ' '}${request}`;
      assert.deepEqual([parse(text), parse.split(text)], [null, null], text);
    }
  }
});

test('משפט לא מוכר לא הופך לפעולה', (t) => {
  const parse = setup(t);
  for (const text of ['מה דעתך על החיים', 'כתוב לי שיר', 'תשלח לי את הקובץ', 'כמה עולה אייפון', 'מה מחיר הדירות', 'מה NATO', 'מה הבעיה', 'ספר לי בדיחה', 'תוסיף חלב', 'אני אוהב את כבה', '', '   ', 'אל תכבה את המחשב', 'אל תשלח לדנה כלום', 'מה יקרה אם אמחק את הקובץ']) {
    assert.equal(parse(text), null, text);
  }
  const free = [
    'אני לא רוצה לכבות את המחשב', 'לא לכבות את המחשב', 'למה המחשב נכבה אתמול', 'מישהו סגר לי את כרום', 'תסגור את כל החלונות', 'אל תגיד לאמא שאני מאחר', 'אתמול שלחתי לדנה הודעה',
    'שלח לי מייל עם הסיכום', 'תודיע לי כשאנבידיה עולה', 'תגיד לי שאני מלך', 'תגיד למה הבורסה ירדה', 'הודעה לעיתונות', 'תעדכן את התוכנה', 'תרשום לי סיכום של החדשות', 'מה לכתוב לאמא',
    'למה הבורסה ירדה היום?', 'איך נסגרה הבורסה אתמול', 'כדאי לי לקנות אנבידיה?', 'מה הדבר הכי חשוב', 'מה קרה לך', 'חפש בגוגל', 'תפתח לי',
    'אמא שלי הגיעה', 'דנה כתבה לי', 'שלחתי לדנה מייל', 'אמא שאלה מה נשמע', 'אם אמא מתקשרת תגיד לה שאני עסוק', 'אל תכתוב לדנה', 'תפסיק לשלוח לי הודעות', 'תשלח את הכסף לדנה', 'תעביר לדנה מאה שקל', 'תשלח את זה מחר',
    'אל תסגור את וורד', 'לא לנעול', 'אני לא צריך את האקסל', 'אני לא רוצה חדשות', 'תמחק הכל', 'תמחק את ההודעה של דנה', 'אל תרשום את זה', 'תתקשר לדנה', 'תזיז לי את הפגישה', 'מה השעה בניו יורק', 'מה מזג האוויר מחר',
  ];
  for (const text of free) assert.equal(parse(text), null, text);
});
