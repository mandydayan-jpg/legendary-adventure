import { isDeepStrictEqual } from 'node:util';
import { isKnownApp } from '../actions/system.js';
import { cleanCommand, parseCommand, REQUEST_START } from './commands.js';

const MAX_JOINTS = 5;
/** " ותגיד", ", תפתח", " ואז תנעל", " ו-ynet". */
const JOINT = /(?:\s*,\s*|\s+(?=ו))(?:(?:ו?אז|ואחר כך|ואחרי זה|וגם)\s+)?(?:ו-?)?(?=\S)/g;
const STARTS_REQUEST = new RegExp(`^${REQUEST_START}(?:\\s|$)`, 'i');
/** "תפתח אותו" לא מובן לבד. */
const REFERS_BACK = /(?:^|\s)(?:אותו|אותה|אותם|אותן|זה|זאת|עליו|עליה|עליהם|שלו|שלה|שלהם|שם|לו|לה|להם)(?=[\s?!.]|$)/;
/** "תמצא את החוזה ותפתח אותו": ליד כל תוצאה יש כפתור פתיחה. */
const OPEN_IT = /^(?:תפתח|תפתחי|פתח|פתחי|לפתוח)(?: לי)? אות(?:ו|ה|ם|ן)$/;

const isAbout = (...kinds) => ({ type, action }) => kinds.includes(action ?? type);
/** בקשות שמילים נוספות בסופן יכולות להיות חלק מהן: "חדשות על ביבי וגנץ". */
const endsWithFreeText = isAbout('newsTopic', 'files', 'web_search', 'create_folder');
/** תוכן נמשך עד סוף המשפט, ולא מפרידים בתוכו. */
const takesTheRest = isAbout('message', 'create_note', 'run_command');
/** "איך להכין לחם וכמה זמן לאפות" הוא חיפוש אחד, ועל כיבוי עם המשך לא מובן לא שואלים בכלל. */
const needsAll = isAbout('web_search', 'power');
/** "תפתח את כרום ואת יוטיוב": הפועל תקף גם לחלק השני. */
const sharesVerb = isAbout('open_app', 'open_url', 'open_folder', 'close_app', 'watch');

function isComplete({ type, action, params, unknown, text }, said) {
  if (['unknownSite', 'noReminders', 'sendLimit', 'approveBySpeech'].includes(type)) return false;
  // "תצלם מסך ותשלח לדנה" הוא לא בקשה להודעה חדשה, אבל "תשלח הודעה לדנה" כן.
  if (type === 'message') return !unknown && (text !== '' || /הודע|מייל|וו?אטסאפ/.test(said));
  return !['open_app', 'close_app'].includes(action) || isKnownApp(params.name);
}

/** "מה חדש על אנבידיה ומה המחיר שלה": הכינוי מתייחס לשם שכבר נאמר, ורק כשיוצאת מזה שאלה ברורה. */
function aboutTheSame(first, said, context) {
  const name = first.type === 'quote' ? first.name : first.type === 'newsTopic' ? first.query : null;
  const full = said.replace(/(^|\s)(?:(של)(?:ו|ה|הם)|(על)(?:יו|יה|יהם))(?=[\s?!.]|$)/, (_, before, of, on) => `${before}${of ?? on} ${name}`);
  const intent = name && full !== said ? parseCommand(full, context) : null;
  return ['quote', 'newsTopic'].includes(intent?.type) ? { intents: [intent], complete: true } : null;
}

const unknownRest = (said) => ({ intents: [{ type: 'unknownRest', text: said.replace(/[\s?!.]+$/, '') }], complete: false });

function understand(said, context) {
  const parts = splitRequests(said, context);
  if (parts?.complete) return parts;
  const whole = parseCommand(said, context);
  return whole && isComplete(whole, said) ? { intents: [whole], complete: true } : parts;
}

/** מה שבא אחרי הבקשה הראשונה, או null כשהוא בכלל חלק ממנה. */
function understandRest(first, said, text, context) {
  if (REFERS_BACK.test(said)) {
    if (OPEN_IT.test(said) && endsWithFreeText(first)) return { intents: [], complete: false };
    return aboutTheSame(first, said, context) ?? unknownRest(said);
  }
  const again = sharesVerb(first) && !STARTS_REQUEST.test(said) ? understand(`${text.split(/\s/, 1)[0]} ${said}`, context) : null;
  if (again?.complete) return again;
  if (STARTS_REQUEST.test(said)) return understand(said, context) ?? unknownRest(said);
  if (endsWithFreeText(first)) return null;
  // "מה המחיר של אפל וטסלה", "מה חדש בכלכלה ובספורט": רק עוד מאותו הדבר.
  const more = understand(said, context);
  return more?.complete && more.intents.every(({ type }) => type === first.type) ? more : unknownRest(said);
}

/**
 * "תפתח כרום ותגיד לי מה השעה" הן שתי בקשות. מפרידים רק אחרי בקשה מלאה ומובנת בפני עצמה.
 * @returns {{ intents: object[], complete: boolean } | null} הכוונות לפי הסדר. complete הוא false כשחלק מהמשפט לא הובן,
 * ומה שנאמר שם מופיע בכוונה מסוג unknownRest.
 */
export function splitRequests(input, context) {
  const text = cleanCommand(input);
  const joints = [...text.matchAll(JOINT)];
  if (joints.length > MAX_JOINTS) return null;
  let partial = null;
  for (const joint of joints) {
    const start = text.slice(0, joint.index);
    const first = parseCommand(start, context);
    if (!first || !isComplete(first, start) || takesTheRest(first)) continue;
    const rest = understandRest(first, text.slice(joint.index + joint[0].length), text, context);
    if (!rest) continue;
    const parts = { intents: [first, ...rest.intents.filter((intent) => !isDeepStrictEqual(intent, first))], complete: rest.complete };
    if (parts.complete) return parts;
    if (!needsAll(first)) partial ??= parts;
  }
  return partial;
}
