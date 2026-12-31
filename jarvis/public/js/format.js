const SIGNS = { USD: '$', ILS: '₪', EUR: '€', GBP: '£' };

export const NO_DATA = 'אין נתון';

export const number = (value, decimals = 2) => value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
export const time = (at) => new Date(at).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', hour12: false });

export function moment(at) {
  if (!at) return NO_DATA;
  const date = new Date(at);
  if (date.toDateString() === new Date().toDateString()) return time(at);
  return `${date.getDate()}.${date.getMonth() + 1} ${time(at)}`;
}

const count = (amount, one, two, many) => (amount === 1 ? one : amount === 2 ? two : `${amount} ${many}`);

export function ago(at, now = Date.now()) {
  if (!at) return 'שעה לא ידועה';
  const minutes = Math.round((now - at) / 60_000);
  if (minutes < 1) return 'עכשיו';
  if (minutes < 60) return `לפני ${count(minutes, 'דקה', 'שתי דקות', 'דקות')}`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `לפני ${count(hours, 'שעה', 'שעתיים', 'שעות')}`;
  return `לפני ${count(Math.round(hours / 24), 'יום', 'יומיים', 'ימים')}`;
}

/** מחיר עם המטבע שלו. נייר ערך בתל אביב נסחר באגורות, וזה מצוין במפורש. */
export function price(quote, kind) {
  const amount = number(quote.price, quote.decimals);
  if (kind === 'index') return amount;
  if (quote.currency === 'ILA') return `${amount} אג׳`;
  return SIGNS[quote.currency] ? `${SIGNS[quote.currency]}${amount}` : `${amount} ${quote.currency}`.trim();
}

export function bytes(value) {
  if (value === null || value === undefined) return NO_DATA;
  // בעברית, כי באותיות לועזיות הדפדפן הופך את הסדר של המספר והיחידה.
  const units = ['בתים', 'קילו', 'מגה', 'ג׳יגה', 'טרה'];
  let amount = value;
  let unit = 0;
  while (amount >= 1024 && unit < units.length - 1) {
    amount /= 1024;
    unit += 1;
  }
  return `${amount >= 100 || unit === 0 ? Math.round(amount) : amount.toFixed(1)} ${units[unit]}`;
}

/** שם קובץ כמו "חוזה 2026.pdf" מוצג בתוך משפט בעברית כ-"pdf.2026", אם לא מסמנים לדפדפן שזה רצף אחד. */
export const tidy = (text) => String(text ?? '').replace(/(?<![\w.])\d[\w.-]*\.[A-Za-z]\w*/g, '\u2066$&\u2069');

export function phone(digits) {
  if (!digits) return '';
  if (!digits.startsWith('972')) return `+${digits}`;
  const local = `0${digits.slice(3)}`;
  const prefix = local.length === 10 ? 3 : 2;
  return `${local.slice(0, prefix)}-${local.slice(prefix)}`;
}

/** "ynet, מאקו ועוד 5" */
export function outlets(list, shown = 2) {
  const names = list.slice(0, shown).map((outlet) => outlet.name).join(', ');
  return list.length > shown ? `${names} ועוד ${list.length - shown}` : names;
}

/** "ynet, מאקו ועוד 5 · לפני שעה". כשאין מקום בשורה אחת, הזמן יורד לשורה הבאה בשלמותו. */
export const reported = (story) => `${outlets(story.outlets)} ${`· ${ago(story.latestPublishedAt)}`.replaceAll(' ', '\u00a0')}`;

export const STATES = {
  done: 'בוצע', handed_off: 'ממתין לשליחה ב-WhatsApp', failed: 'נכשל', cancelled: 'בוטל', expired: 'פג הזמן',
  awaiting_first: 'ממתין לאישור', awaiting_second: 'ממתין לאישור שני', executing: 'מתבצע', editing: 'בעריכה',
};
