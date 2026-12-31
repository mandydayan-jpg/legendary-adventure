import { asOf, formatNumber, joinHebrew } from '../text.js';

/** ניסוח של נתונים אמיתיים למשפטים קצרים. כל מספר כאן מגיע ישירות מהנתון עצמו. */

const UNITS = { ILS: 'שקלים', USD: 'דולר', EUR: 'אירו', GBP: 'ליש"ט', ILA: 'אגורות' };

export function changePhrase(changePct) {
  if (changePct === null || changePct === undefined) return 'אין נתון על השינוי';
  const rounded = Math.abs(changePct).toFixed(2);
  if (rounded === '0.00') return 'ללא שינוי';
  return `${changePct > 0 ? 'עלייה' : 'ירידה'} של ${rounded}%`;
}

export function priceText(quote, kind) {
  const amount = formatNumber(quote.price, quote.decimals);
  if (kind === 'index') return `${amount} נקודות`;
  return `${amount} ${UNITS[quote.currency] ?? quote.currency}`.trim();
}

export function quoteSentence({ name, kind, quote }, now = Date.now()) {
  if (!quote) return `${name}: אין נתון`;
  const change = quote.changePct === null ? changePhrase(null) : `${changePhrase(quote.changePct)} מהסגירה הקודמת`;
  return `${name}: ${priceText(quote, kind)}, ${change}. ${asOf(quote.marketTime, now)}.`;
}

/** "ynet, מאקו ועוד 5 מקורות" */
export function outletsPhrase(outlets) {
  const names = outlets.slice(0, 2).map((outlet) => outlet.name);
  const more = outlets.length - names.length;
  if (more <= 0) return joinHebrew(names);
  return `${names.join(', ')} ועוד ${more === 1 ? 'מקור אחד' : `${more} מקורות`}`;
}

export function storySentence(story) {
  const title = story.title.replace(/[\s.]+$/, '');
  return `${title}${/[?!…]$/.test(title) ? '' : '.'} לפי ${outletsPhrase(story.outlets)}.`;
}
