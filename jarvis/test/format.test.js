import assert from 'node:assert/strict';
import test from 'node:test';
import { ago, bytes, outlets, phone, price, reported, tidy } from '../public/js/format.js';

const MINUTE = 60_000;

test('זמן שעבר נכתב בעברית תקינה', () => {
  const now = Date.now();
  const cases = [[0, 'עכשיו'], [1, 'לפני דקה'], [2, 'לפני שתי דקות'], [30, 'לפני 30 דקות'], [60, 'לפני שעה'], [120, 'לפני שעתיים'], [300, 'לפני 5 שעות'], [24 * 60, 'לפני יום'], [48 * 60, 'לפני יומיים'], [96 * 60, 'לפני 4 ימים']];
  for (const [minutes, text] of cases) assert.equal(ago(now - minutes * MINUTE, now), text);
  assert.equal(ago(null), 'שעה לא ידועה');
});

test('מחיר מוצג תמיד עם המטבע שלו', () => {
  assert.equal(price({ price: 182.3, decimals: 2, currency: 'USD' }, 'stock'), '$182.30');
  assert.equal(price({ price: 9120, decimals: 2, currency: 'ILA' }, 'stock'), '9,120.00 אג׳');
  assert.equal(price({ price: 3.5214, decimals: 4, currency: 'ILS' }, 'currency'), '₪3.5214');
  assert.equal(price({ price: 10, decimals: 2, currency: 'SEK' }, 'stock'), '10.00 SEK');
  assert.equal(price({ price: 6912.4, decimals: 2, currency: 'USD' }, 'index'), '6,912.40', 'מדד הוא מספר נקודות, לא סכום');
});

test('נפח, טלפון ורשימת מקורות', () => {
  assert.deepEqual([null, 0, 1536, 48000, 16.9 * 1024 ** 3].map(bytes), ['אין נתון', '0 בתים', '1.5 קילו', '46.9 קילו', '16.9 ג׳יגה']);
  assert.deepEqual(['972501234567', '97231234567', '14155550123', ''].map(phone), ['050-1234567', '03-1234567', '+14155550123', '']);
  assert.equal(outlets([{ name: 'א' }, { name: 'ב' }, { name: 'ג' }, { name: 'ד' }]), 'א, ב ועוד 2');
  assert.equal(reported({ outlets: [{ name: 'א' }, { name: 'ב' }], latestPublishedAt: Date.now() - 5 * MINUTE }), 'א, ב ·\u00a0לפני\u00a05\u00a0דקות');
});

test('שם קובץ שמתחיל במספר נשאר בסדר הנכון, ושאר הטקסט לא משתנה', () => {
  assert.equal(tidy('חוזה שכירות 2026.pdf'), 'חוזה שכירות \u20662026.pdf\u2069');
  for (const text of ['עלייה של 4.24%', 'המחיר 182.31 דולר', 'www.ynet.co.il', 'סיכום.docx', 'בשעה 14:05.', '']) assert.equal(tidy(text), text);
  assert.equal(tidy(null), '');
});
