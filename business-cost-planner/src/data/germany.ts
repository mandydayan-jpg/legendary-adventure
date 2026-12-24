import type { ContributionRule, ContributionScheme, Datum, Jurisdiction } from '../engine/reference.ts';
import { COLLECTED, MARKET_MONTHS, statutory, surveyed } from './define.ts';

const country = 'c-de';
const berlin = 'de-ber';
const mitte = 'de-ber-mitte';
const kreuzberg = 'de-ber-fk';
const neukoelln = 'de-ber-nk';

const YEAR_2026 = { valid_from: '2026-01-01', valid_until: '2026-12-31' } as const;
const YEAR_2027 = { valid_from: '2027-01-01', valid_until: '2027-12-31' } as const;

const law = (entry: Parameters<typeof statutory>[2]): Datum => statutory(country, 'EUR', entry);
const guide = (entry: Parameters<typeof surveyed>[2]): Datum => surveyed(country, 'EUR', entry);
const rent = (place: string, entry: Parameters<typeof surveyed>[2]): Datum =>
  surveyed(place, 'EUR', { ...entry, as_of: '2026-09-30' }, MARKET_MONTHS);

export const GERMANY_DATA: readonly Datum[] = [
  law({ slot: 'tax_rate', unit: 'rate', typical: 0.19, confidence: 'verified', sources: ['eu_vat'], valid_until: null }),
  law({ slot: 'min_wage', unit: 'fte_hour', typical: 13.9, confidence: 'verified', sources: ['de_min_wage'], ...YEAR_2026 }),
  law({ slot: 'min_wage', unit: 'fte_hour', typical: 14.6, confidence: 'verified', sources: ['de_min_wage'], ...YEAR_2027 }),

  /* Registration */
  ...['unregistered', 'registered'].map((form) =>
    statutory(berlin, 'EUR', { slot: `registration.${form}`, unit: 'once', min: 15, typical: 15, max: 26, confidence: 'verified', sources: ['de_trade_registration'], valid_until: null, note: 'Gewerbeanmeldung: 15 מקוון, 26 בפנייה אישית' }),
  ),
  statutory(berlin, 'EUR', { slot: 'registration.company', unit: 'once', min: 621.55, typical: 621.55, max: 1212, confidence: 'benchmark', sources: ['de_company_formation', 'de_trade_registration'], valid_until: null, note: 'נוטריון ומרשם לפי תקנון לדוגמה, ועוד 31 לרישום העסק. הון מניות של 25,000 (12,500 בהקמה) אינו הוצאה ואינו כלול' }),
  law({ slot: 'registration.company', unit: 'once', min: 590.55, typical: 590.55, max: 1181, confidence: 'benchmark', sources: ['de_company_formation'], valid_until: null, note: 'נוטריון ומרשם. הון מניות של 25,000 (12,500 בהקמה) אינו הוצאה ואינו כלול' }),

  /* Opening costs */
  guide({ slot: 'fit_out.cafe', unit: 'once', min: 15_000, max: 35_000, area_up_to: 80, confidence: 'estimate', sources: ['de_cafe_renovation'], note: 'תקציב לכל הפרויקט, לבית קפה עם 30-40 מושבים' }),
  guide({ slot: 'fit_out.cafe', unit: 'once', min: 35_000, max: 80_000, area_above: 80, confidence: 'estimate', sources: ['de_cafe_renovation'], note: 'תקציב לכל הפרויקט, לבית קפה עם 50-80 מושבים' }),
  guide({ slot: 'fit_out.shop', unit: 'm2', min: 590, typical: 590, max: 961, confidence: 'benchmark', sources: ['de_shop_fitting'], note: 'חנות אופנה 590, חנות מזון 961. כולל ריהוט ומדפים' }),
  guide({ slot: 'furniture.shop', unit: 'once', typical: 0, confidence: 'benchmark', sources: ['de_shop_fitting'], note: 'כלול בעלות התאמת החנות' }),
  guide({ slot: 'equipment.cafe', unit: 'once', min: 13_000, max: 35_000, confidence: 'estimate', sources: ['de_cafe_guide'], note: 'מכונת קפה 5-15 אלף, מטבח וקירור 8-20 אלף' }),
  guide({ slot: 'furniture.cafe', unit: 'once', min: 8000, max: 25_000, confidence: 'estimate', sources: ['de_cafe_guide'] }),
  guide({ slot: 'pos', unit: 'once', min: 1000, max: 3000, confidence: 'estimate', sources: ['de_cafe_guide'], note: 'קופה עם רכיב האבטחה (TSE) שהחוק מחייב' }),

  /* Rent, net of service charges */
  rent(mitte, { slot: 'rent.shop', unit: 'm2_month', typical: 32.67, confidence: 'benchmark', sources: ['de_rent_mitte'] }),
  rent(kreuzberg, { slot: 'rent.shop', unit: 'm2_month', min: 15, typical: 27.5, max: 30, confidence: 'benchmark', sources: ['de_rent_fk', 'de_rent_districts'] }),
  rent(neukoelln, { slot: 'rent.shop', unit: 'm2_month', min: 15, max: 30, confidence: 'estimate', sources: ['de_rent_districts'] }),
  rent(mitte, { slot: 'rent.office', unit: 'm2_month', typical: 29.83, confidence: 'benchmark', sources: ['de_rent_mitte'] }),
  rent(kreuzberg, { slot: 'rent.office', unit: 'm2_month', typical: 30.08, confidence: 'benchmark', sources: ['de_rent_fk'] }),

  /* Pay */
  surveyed(country, 'EUR', { slot: 'wage.cafe', unit: 'fte_month', typical: 2510, confidence: 'benchmark', sources: ['de_service_wages'], as_of: '2024-12-31', note: 'חציון ארצי לעובדי שירות' }, 24),
  surveyed(berlin, 'EUR', { slot: 'wage.shop', unit: 'fte_month', typical: 2956, confidence: 'benchmark', sources: ['de_retail_wages'], as_of: '2024-12-31', note: 'חציון בברלין' }, 24),
  surveyed(berlin, 'EUR', { slot: 'wage.office', unit: 'fte_year', min: 28_000, typical: 33_100, max: 38_300, confidence: 'benchmark', sources: ['de_office_wages'], note: 'עובדי אדמיניסטרציה; עובד מקצועי משתכר יותר' }, MARKET_MONTHS),

  /* Running costs */
  ...['cafe', 'shop', 'office'].map((use) =>
    guide({ slot: `insurance.${use}`, unit: 'year', min: 425, max: 950, confidence: 'estimate', sources: ['de_insurance'], note: 'אחריות 200-500 ותכולה 225-450, לעסק קטן כלשהו' }),
  ),
  ...['unregistered', 'registered'].map((form) =>
    guide({ slot: `accounting.${form}`, unit: 'year', min: 1460, max: 4500, confidence: 'estimate', sources: ['de_accountant'], note: '80-250 לחודש ודוח שנתי 500-1,500' }),
  ),
  guide({ slot: 'accounting.company', unit: 'month', min: 300, max: 800, confidence: 'estimate', sources: ['de_accountant'] }),
];

const SOCIAL_RULES: readonly ContributionRule[] = [
  { name: 'פנסיה 9.3%', rate: 0.093, from: 0, to: null },
  { name: 'אבטלה 1.3%', rate: 0.013, from: 0, to: null },
  { name: 'בריאות 7.3% + 1.45%', rate: 0.0875, from: 0, to: null },
  { name: 'סיעוד 1.8%', rate: 0.018, from: 0, to: null },
];
const SOCIAL_NOTE = 'לא כולל Umlagen (U1, U2, חדלות פירעון) וביטוח תאונות עבודה. מעל תקרות השכר ההפרשה בפועל נמוכה יותר';

export const GERMANY_CONTRIBUTIONS: readonly ContributionScheme[] = [
  {
    place: country, currency: 'EUR', rules: SOCIAL_RULES, allowance: 0, confidence: 'verified', sources: ['de_social_2026'],
    as_of: COLLECTED, ...YEAR_2026, expiry: 'law', note: SOCIAL_NOTE,
  },
  {
    place: country, currency: 'EUR', rules: SOCIAL_RULES, allowance: 0, confidence: 'benchmark',
    sources: ['de_pension_2027', 'de_health_2027', 'de_care_2027', 'de_unemployment_2027'],
    as_of: COLLECTED, ...YEAR_2027, expiry: 'law', note: SOCIAL_NOTE,
  },
];

export const GERMANY: Jurisdiction = {
  country: 'DE',
  tax_name: 'USt',
  tax_status: { rent: 'exempt', insurance: 'exempt', wages: 'out_of_scope', public_fee: 'out_of_scope', payment_fee: 'exempt' },
  tax_note: 'שכירות פטורה מ-USt לפי § 4 Nr. 12 UStG, אלא אם בעל הנכס ויתר על הפטור (§ 9).',
  tax_sources: ['eu_vat', 'de_rent_vat'],
  full_time: { weekly: 40 },
  forms: [
    {
      form: 'unregistered',
      label: 'Kleinunternehmer (§ 19 UStG)',
      summary: 'מקביל לעוסק פטור: ה-USt על ההוצאות הוא עלות.',
      recovers_tax: false,
      ceiling: { amount: 25_000, currency: 'EUR', source: 'de_small_business', as_of: COLLECTED, valid_until: null },
    },
    { form: 'registered', label: 'Einzelunternehmen', summary: 'מקביל לעוסק מורשה: מנכה USt תשומות.', recovers_tax: true, ceiling: null },
    { form: 'company', label: 'GmbH', summary: 'חברה בערבון מוגבל. מנכה USt תשומות; נוספות עלויות נוטריון ומרשם.', recovers_tax: true, ceiling: null },
  ],
};
