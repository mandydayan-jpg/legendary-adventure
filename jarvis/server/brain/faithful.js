/**
 * בדיקה שתקציר לא הוסיף מספרים. כל מספר בתקציר, בספרות או במילים,
 * חייב להופיע גם בטקסט המקורי.
 */

const WORDS = {
  2: 'שניים שתיים שני שתי two',
  3: 'שלוש שלושה שלושת three',
  4: 'ארבע ארבעה ארבעת four',
  5: 'חמש חמישה חמשת five',
  6: 'שש שישה ששת six',
  7: 'שבע שבעה שבעת seven',
  8: 'שמונה שמונת eight',
  9: 'תשע תשעה תשעת nine',
  10: 'עשר עשרה עשרת ten',
  20: 'עשרים twenty',
  30: 'שלושים thirty',
  40: 'ארבעים forty',
  50: 'חמישים fifty',
  60: 'שישים sixty',
  70: 'שבעים seventy',
  80: 'שמונים eighty',
  90: 'תשעים ninety',
  100: 'מאה',
  200: 'מאתיים',
  1000: 'אלף',
  2000: 'אלפיים',
  tens: 'עשרות dozens',
  hundreds: 'מאות hundreds hundred',
  thousands: 'אלפי אלפים thousands thousand',
  millions: 'מיליון מיליוני מיליונים million millions',
  billions: 'מיליארד מיליארדי מיליארדים billion billions',
};
const VALUE_OF = new Map(Object.entries(WORDS).flatMap(([value, words]) => words.split(' ').map((word) => [word, value])));

/** "ב-1,200" ו"1200" הם אותו מספר. */
export function numbersIn(text) {
  const found = new Set();
  for (const [digits] of String(text).matchAll(/\d+(?:[.,:/]\d+)*/g)) found.add(digits.replace(/,(?=\d{3}(?!\d))/g, ''));
  for (const [word] of String(text).toLowerCase().matchAll(/[a-z\u05d0-\u05ea]+/g)) {
    // אות שימוש אחת או שתיים לפני המילה: "לשלושה", "ובעשרות".
    const value = [word, word.slice(1), word.slice(2)].map((form) => VALUE_OF.get(form)).find(Boolean);
    if (value) found.add(value);
  }
  return found;
}

export function isFaithful(summary, source) {
  const allowed = numbersIn(source);
  return [...numbersIn(summary)].every((number) => allowed.has(number));
}
