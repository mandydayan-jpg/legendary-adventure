/** עזרי ניסוח בעברית. כולם פועלים על נתונים שהתקבלו, ולא מוסיפים מידע. */

export const formatNumber = (value, decimals = 2) => value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

/** "ynet, מאקו וכאן". לפני שם באנגלית נכתב "ו-". */
export function joinHebrew(items) {
  const list = items.filter(Boolean);
  if (list.length < 2) return list[0] ?? '';
  const last = list.at(-1);
  return `${list.slice(0, -1).join(', ')} ${/^[\u05d0-\u05ea]/.test(last) ? 'ו' : 'ו-'}${last}`;
}

export const formatTime = (time) => new Date(time).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', hour12: false });
export const formatDay = (time) => new Date(time).toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long' });
export const formatFullDate = (time) => new Date(time).toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

export const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

/** "נכון לשעה 14:05" באותו יום, או "נכון ל-30.12 בשעה 14:05" ביום אחר. */
export function asOf(time, now = Date.now()) {
  if (sameDay(time, now)) return `נכון לשעה ${formatTime(time)}`;
  const date = new Date(time);
  return `נכון ל-${date.getDate()}.${date.getMonth() + 1} בשעה ${formatTime(time)}`;
}

export function greeting(time) {
  const hour = new Date(time).getHours();
  if (hour < 5) return 'שלום'; // לפנות בוקר לא אומרים "ערב טוב", ו"לילה טוב" הוא פרידה
  if (hour < 12) return 'בוקר טוב';
  if (hour < 17) return 'צהריים טובים';
  return 'ערב טוב';
}

export function formatBytes(bytes) {
  if (bytes === null || bytes === undefined) return 'אין נתון';
  const units = ['בתים', 'קילו', 'מגה', 'ג׳יגה', 'טרה'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}
