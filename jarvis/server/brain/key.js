import { UserError } from '../errors.js';

/** תחילת המפתח אומרת לאיזה שירות הוא שייך: AIza ו-AQ. של Gemini, ו-sk-ant- של Claude. */
const KEY = /(?:AIza|AQ\.|sk-ant-)[\w-]+/;
const ONLY_KEY = new RegExp(`^${KEY.source}$`);

/** מפתח סודי של שירות כלשהו, בתוך טקסט אחר. */
export const SECRET_KEY = /sk-ant-|\b(?:sk-|gsk_|xai-|AIza|AQ\.)[\w-]{20,}/i;

export const serviceOf = (key) => (key.startsWith('sk-ant-') ? 'Claude' : 'Gemini');

/** האורך של מפתחות מהסוגים האלה קבוע, ולכן קצר יותר אומר שהועתק רק חלק. */
export const isCut = (key) => key.length < (key.startsWith('AIza') ? 39 : key.startsWith('sk-ant-api') ? 100 : 0);

const INSTEAD = 'כאן אפשר לחבר מפתח של Gemini, שיש לו מסלול חינמי, או של Claude.';
const PROBLEMS = [
  [/\.{3}|[…•●*]/, 'זה מפתח מקוצר, וחלק מהתווים שלו מוסתרים. צריך להעתיק את המפתח המלא, עם כפתור ההעתקה שבאתר.'],
  [/sk-ant-admin/, 'זה מפתח ניהול של Claude, והוא לא יכול לענות על שאלות. צריך מפתח רגיל, מעמוד המפתחות.'],
  [/sk-ant-oat/, 'זה קוד כניסה של Claude Code, ולא מפתח. צריך מפתח רגיל, מעמוד המפתחות.'],
];

/**
 * מוצא את המפתח במה שהודבק. מותר שיודבקו איתו מירכאות, שם של משתנה,
 * שבירת שורה או תווים שלא רואים. מה שלא יכול לעבוד נדחה כאן, עם הסבר מה כן צריך.
 */
export function readKey(pasted) {
  if (typeof pasted !== 'string') throw new UserError('המפתח צריך להיות טקסט');
  const text = pasted.replace(/\p{Cf}/gu, '').trim();
  if (!text) return '';
  const joined = text.replace(/\s+/g, '');
  const problem = PROBLEMS.find(([pattern]) => pattern.test(joined));
  if (problem) throw new UserError(problem[1]);
  const [key] = (ONLY_KEY.test(joined) ? joined : text).match(KEY) ?? [''];
  if (key && key.length <= 500) return key;
  if (/(?:^|\W)(?:sk-(?!ant-)|gsk_|xai-)/.test(joined)) throw new UserError(`זה מפתח של שירות AI אחר. ${INSTEAD}`);
  throw new UserError(`זה לא נראה כמו מפתח AI. ${INSTEAD} מפתח של Gemini מתחיל ב-AQ. או ב-AIza, ומפתח של Claude ב-sk-ant.`);
}
