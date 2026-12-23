import type { ContributionScheme, Datum, Jurisdiction } from '../engine/reference.ts';
import { COLLECTED, MARKET_MONTHS, escalated, statutory, surveyed } from './define.ts';

const country = 'c-il';
const telAviv = 'il-tlv';
const jerusalem = 'il-jlm';
const haifa = 'il-hfa';

const YEAR_2026 = { valid_from: '2026-01-01', valid_until: '2026-12-31' } as const;
/** The minimum wage and the municipal licence fee are updated every April. */
const FROM_APRIL_2026 = { valid_from: '2026-04-01', valid_until: '2027-03-31' } as const;

const law = (entry: Parameters<typeof statutory>[2]): Datum => statutory(country, 'ILS', entry);
const guide = (entry: Parameters<typeof surveyed>[2]): Datum => surveyed(country, 'ILS', entry);

/* ---------- Municipal property tax (arnona), 2026 and the statutory update for 2027 ---------- */

const ZONE_NOTE = 'התעריף תלוי באזור הארנונה של הכתובת; הטווח מכסה את כל האזורים';
const NATIONAL_NOTE = 'טווח התעריפים המותר בחוק לכל הרשויות; אין בידינו את צו הארנונה של הרשות הזאת';

const arnona2026: readonly Datum[] = [
  statutory(telAviv, 'ILS', {
    slot: 'property_tax.cafe', unit: 'm2_year', min: 291.96, max: 449.78, confidence: 'benchmark',
    sources: ['il_arnona_tlv'], ...YEAR_2026, note: ZONE_NOTE,
  }),
  ...['shop', 'office'].map((use) =>
    statutory(telAviv, 'ILS', {
      slot: `property_tax.${use}`, unit: 'm2_year', min: 307.74, typical: 375.07, max: 449.78, confidence: 'benchmark',
      sources: ['il_arnona_tlv'], ...YEAR_2026, note: `${ZONE_NOTE}. הערך המייצג הוא אזור 2`,
    }),
  ),
  ...['cafe', 'shop', 'office'].flatMap((use) => [
    statutory(jerusalem, 'ILS', {
      slot: `property_tax.${use}`, unit: 'm2_year', typical: 390.19, area_up_to: 150, confidence: 'benchmark',
      sources: ['il_arnona_jlm'], ...YEAR_2026, note: 'תעריף אחיד בעיר עד 150 מ"ר',
    }),
    statutory(jerusalem, 'ILS', {
      slot: `property_tax.${use}`, unit: 'm2_year', typical: 402.67, area_above: 150, confidence: 'benchmark',
      sources: ['il_arnona_jlm'], ...YEAR_2026, note: 'תעריף אחיד בעיר מעל 150 מ"ר',
    }),
    statutory(haifa, 'ILS', {
      slot: `property_tax.${use}`, unit: 'm2_year', min: 233.34, max: 383.1, confidence: 'benchmark',
      sources: ['il_arnona_haifa'], ...YEAR_2026, note: ZONE_NOTE,
    }),
    law({
      slot: `property_tax.${use}`, unit: 'm2_year', min: 80.64, max: 455.94, confidence: 'estimate',
      sources: ['il_arnona_band'], ...YEAR_2026, note: NATIONAL_NOTE,
    }),
  ]),
];

const UPDATE_2027 = 'תעריף 2026 בתוספת העדכון האוטומטי של 3.05% לשנת 2027; יש לוודא מול צו 2027';
const arnona2027 = arnona2026.map((datum) => escalated(datum, 0.0305, 2027, 'il_arnona_update', UPDATE_2027));

/* ---------- Prices ---------- */

export const ISRAEL_DATA: readonly Datum[] = [
  law({ slot: 'tax_rate', unit: 'rate', typical: 0.18, confidence: 'verified', sources: ['il_vat'], valid_from: '2025-01-01', valid_until: null }),
  law({ slot: 'min_wage', unit: 'fte_month', typical: 6443.85, confidence: 'verified', sources: ['il_min_wage'], ...FROM_APRIL_2026 }),

  /* Registration and licensing */
  law({ slot: 'registration.unregistered', unit: 'once', typical: 0, confidence: 'verified', sources: ['il_open_exempt'], valid_until: null, note: 'פתיחת התיק ברשות המסים אינה כרוכה באגרה' }),
  law({ slot: 'registration.registered', unit: 'once', typical: 0, confidence: 'verified', sources: ['il_open_licensed'], valid_until: null, note: 'פתיחת התיק ברשות המסים אינה כרוכה באגרה' }),
  law({ slot: 'registration.company', unit: 'once', min: 2559, typical: 2559, max: 3123, confidence: 'verified', sources: ['il_company_fees'], ...YEAR_2026, note: 'רישום מקוון 2,559; רישום בנייר 3,123' }),
  law({ slot: 'annual_fee.company', unit: 'year', min: 1338, typical: 1338, max: 1777, confidence: 'verified', sources: ['il_company_fees'], ...YEAR_2026, note: 'האגרה המופחתת חלה בתשלום עד סוף מרץ' }),
  law({ slot: 'licence.cafe', unit: 'once', typical: 381, confidence: 'benchmark', sources: ['il_licence_fee'], ...FROM_APRIL_2026, note: 'אגרת בקשה לפריט רישוי אחד; עסק עם כמה פריטים משלם על כל אחד' }),
  law({ slot: 'licence.shop', unit: 'once', min: 0, typical: 381, max: 381, confidence: 'benchmark', sources: ['il_licence_fee'], ...FROM_APRIL_2026, note: 'רק אם העסק מופיע בצו רישוי עסקים' }),
  guide({ slot: 'permits.cafe', unit: 'once', min: 12_000, max: 25_000, confidence: 'estimate', sources: ['il_cafe_guide'] }),

  /* Opening costs */
  guide({ slot: 'fit_out.cafe', unit: 'm2', min: 2000, max: 4000, confidence: 'estimate', sources: ['il_cafe_guide'] }),
  guide({ slot: 'fit_out.shop', unit: 'm2', min: 800, max: 2500, confidence: 'estimate', sources: ['il_retail_guide'] }),
  guide({ slot: 'fit_out.office', unit: 'm2', typical: 1300, confidence: 'estimate', sources: ['il_office_guide'], note: 'נגזר מדוגמה אחת: 52,000 ש"ח ל-40 מ"ר' }),
  guide({ slot: 'equipment.cafe', unit: 'once', min: 110_000, max: 250_000, confidence: 'estimate', sources: ['il_cafe_guide'], note: 'מכונת קפה 30-70 אלף, מטבח וקירור 80-180 אלף' }),
  guide({ slot: 'furniture.cafe', unit: 'once', min: 40_000, max: 120_000, confidence: 'estimate', sources: ['il_cafe_guide'] }),
  guide({ slot: 'furniture.shop', unit: 'm2', min: 700, max: 2500, confidence: 'estimate', sources: ['il_shop_furniture'] }),
  guide({ slot: 'pos', unit: 'once', min: 3000, max: 12_000, confidence: 'estimate', sources: ['il_retail_guide'] }),

  /* Rent */
  surveyed(telAviv, 'ILS', { slot: 'rent.office', unit: 'm2_month', min: 74, typical: 100, max: 135, confidence: 'benchmark', sources: ['il_rent_tlv'], as_of: '2026-11-30', note: 'חציון ורבעונים מתוך 2,635 מודעות' }, MARKET_MONTHS),
  surveyed(jerusalem, 'ILS', { slot: 'rent.office', unit: 'm2_month', min: 65, typical: 87, max: 95, confidence: 'benchmark', sources: ['il_rent_index'], as_of: '2026-10-31' }, MARKET_MONTHS),
  surveyed(haifa, 'ILS', { slot: 'rent.office', unit: 'm2_month', min: 50, typical: 60, max: 75, confidence: 'benchmark', sources: ['il_rent_index'], as_of: '2026-10-31' }, MARKET_MONTHS),
  surveyed(telAviv, 'ILS', {
    slot: 'rent.shop', unit: 'm2_month', sample: [60, 74, 110, 130, 145, 150, 155.56, 160, 209.68, 240, 400, 848],
    confidence: 'estimate', sources: ['il_shop_listings'], note: 'מחירי ביקוש מ-12 מודעות, לרוב ברחובות ראשיים',
  }, MARKET_MONTHS),

  /* Pay */
  guide({ slot: 'wage.cafe', unit: 'fte_month', min: 6443.85, typical: 7668, max: 9290, confidence: 'benchmark', sources: ['il_wages'], note: 'ערך מייצג: ברישטה; גבול עליון: טבח' }),
  guide({ slot: 'wage.shop', unit: 'fte_month', min: 6443.85, max: 8500, confidence: 'estimate', sources: [], note: 'לא נמצא מקור ייעודי לשכר מוכרים; הטווח נשען על שכר המינימום ועל שכר התחלתי במשרות דומות' }),
  guide({ slot: 'wage.office', unit: 'fte_month', min: 6500, typical: 8000, max: 10_200, confidence: 'estimate', sources: ['il_office_wages'], note: 'עובדי אדמיניסטרציה; עובד מקצועי משתכר יותר' }),

  /* Running costs */
  guide({ slot: 'utilities.cafe', unit: 'm2_month', typical: 56.25, confidence: 'estimate', sources: ['il_cafe_guide'], note: 'נגזר מדוגמה אחת: 4,500 ש"ח לחודש ל-80 מ"ר' }),
  guide({ slot: 'insurance.cafe', unit: 'year', min: 6000, max: 15_000, confidence: 'estimate', sources: ['il_insurance'] }),
  guide({ slot: 'insurance.shop', unit: 'year', min: 3000, max: 8000, confidence: 'estimate', sources: ['il_insurance'] }),
  guide({ slot: 'insurance.office', unit: 'year', min: 2200, max: 7500, confidence: 'estimate', sources: ['il_insurance', 'il_office_guide'], note: 'ביטוח משרד 1,200-2,500 וביטוח אחריות מקצועית 1,000-5,000' }),
  guide({ slot: 'accounting.unregistered', unit: 'month', min: 150, typical: 150, max: 400, confidence: 'estimate', sources: ['il_accounting'] }),
  guide({ slot: 'accounting.registered', unit: 'month', min: 300, typical: 350, max: 1200, confidence: 'estimate', sources: ['il_accounting'] }),
  guide({ slot: 'accounting.company', unit: 'month', min: 1500, max: 8000, confidence: 'estimate', sources: ['il_accounting'] }),
  guide({ slot: 'marketing.cafe', unit: 'month', typical: 4000, confidence: 'estimate', sources: ['il_cafe_guide'] }),
  guide({ slot: 'marketing.office', unit: 'month', typical: 1500, confidence: 'estimate', sources: ['il_office_guide'] }),
  guide({ slot: 'card_fees', unit: 'revenue_share', typical: 0.0111, confidence: 'benchmark', sources: ['il_card_fees'], as_of: '2026-03-31', note: 'ממוצע לעסקים קטנים ברבעון הראשון של 2026, לפי דיווחים לפיקוח על הבנקים' }),

  ...arnona2026,
  ...arnona2027,
];

export const ISRAEL_CONTRIBUTIONS: readonly ContributionScheme[] = [
  {
    place: country,
    currency: 'ILS',
    // Monthly bands of 7,703 and 51,910, written per year.
    rules: [
      { name: 'ביטוח לאומי 4.51% עד 7,703 לחודש', rate: 0.0451, from: 0, to: 92_436 },
      { name: '7.6% מעל זה', rate: 0.076, from: 92_436, to: 622_920 },
      { name: 'פנסיה 6.5%', rate: 0.065, from: 0, to: null },
      { name: 'פיצויים 6%', rate: 0.06, from: 0, to: null },
    ],
    allowance: 0,
    confidence: 'verified',
    sources: ['il_national_insurance', 'il_pension'],
    as_of: COLLECTED,
    ...YEAR_2026,
    expiry: 'law',
    note: 'לא כולל הבראה, נסיעות, חופשה ומחלה',
  },
];

export const ISRAEL: Jurisdiction = {
  country: 'IL',
  tax_name: 'מע"מ',
  tax_status: { insurance: 'out_of_scope', wages: 'out_of_scope', public_fee: 'out_of_scope' },
  tax_note: 'שכירות מבעל נכס שאינו עוסק עשויה להיות ללא מע"מ.',
  tax_sources: ['il_vat', 'il_exempt_dealer'],
  full_time: { monthly: 182 },
  forms: [
    {
      form: 'unregistered',
      label: 'עוסק פטור',
      summary: 'לא גובה מע"מ ולא מנכה אותו, ולכן המע"מ על ההוצאות הוא עלות.',
      recovers_tax: false,
      ceiling: { amount: 122_833, currency: 'ILS', source: 'il_exempt_dealer', as_of: COLLECTED, valid_until: '2026-12-31' },
    },
    { form: 'registered', label: 'עוסק מורשה', summary: 'מנכה מע"מ תשומות. המע"מ הוא עניין תזרימי ולא עלות.', recovers_tax: true, ceiling: null },
    { form: 'company', label: 'חברה בע"מ', summary: 'מנכה מע"מ תשומות; נוספות אגרות רישום ואגרה שנתית.', recovers_tax: true, ceiling: null },
  ],
};
