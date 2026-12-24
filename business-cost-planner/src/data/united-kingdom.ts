import type { ContributionScheme, Datum, Jurisdiction, RentBasedTax } from '../engine/reference.ts';
import { COLLECTED, MARKET_MONTHS, statutory, surveyed } from './define.ts';

const country = 'c-gb';
const london = 'gb-ldn';

/** UK rates follow the tax year. */
const TAX_YEAR_2026 = { valid_from: '2026-04-01', valid_until: '2027-03-31' } as const;

const law = (entry: Parameters<typeof statutory>[2]): Datum => statutory(country, 'GBP', entry);
const guide = (entry: Parameters<typeof surveyed>[2]): Datum => surveyed(country, 'GBP', entry);
const londonMarket = (entry: Parameters<typeof surveyed>[2]): Datum => surveyed(london, 'GBP', entry, MARKET_MONTHS);

export const UNITED_KINGDOM_DATA: readonly Datum[] = [
  law({ slot: 'tax_rate', unit: 'rate', typical: 0.2, confidence: 'verified', sources: ['gb_vat', 'world_vat'], valid_until: null }),
  law({ slot: 'min_wage', unit: 'fte_hour', typical: 12.71, confidence: 'verified', sources: ['gb_min_wage'], ...TAX_YEAR_2026 }),
  law({ slot: 'min_wage', unit: 'fte_hour', typical: 13.21, confidence: 'verified', sources: ['gb_min_wage_2027'], valid_from: '2027-04-01', valid_until: '2028-03-31' }),

  /* Registration and licensing */
  ...['unregistered', 'registered'].map((form) =>
    guide({ slot: `registration.${form}`, unit: 'once', typical: 0, confidence: 'estimate', sources: [], note: 'הרישום כעצמאי ב-HMRC מוצג ללא אגרה; יש לוודא' }),
  ),
  law({ slot: 'registration.company', unit: 'once', typical: 100, confidence: 'verified', sources: ['gb_company_fees'], valid_from: '2026-02-01', valid_until: null, note: 'רישום דיגיטלי ב-Companies House' }),
  law({ slot: 'annual_fee.company', unit: 'year', typical: 50, confidence: 'verified', sources: ['gb_company_fees'], valid_from: '2026-02-01', valid_until: null, note: 'Confirmation statement דיגיטלי' }),
  law({ slot: 'licence.cafe', unit: 'once', typical: 0, confidence: 'verified', sources: ['gb_food_registration'], valid_until: null, note: 'רישום עסק מזון חינם, לפחות 28 ימים לפני הפתיחה. רישיון אלכוהול או ישיבה ברחוב בנפרד' }),

  /* Opening costs */
  guide({ slot: 'fit_out.cafe', unit: 'm2', min: 800, max: 1500, confidence: 'estimate', sources: ['gb_fit_out'], note: 'ממוצע ארצי; לונדון יקרה יותר' }),
  guide({ slot: 'fit_out.shop', unit: 'm2', min: 300, max: 1560, confidence: 'estimate', sources: ['gb_fit_out', 'gb_shop_fitting'], note: 'שני מדריכים: 300-700, ו-540-1,560 במחירי 2022' }),
  guide({ slot: 'fit_out.office', unit: 'm2', min: 600, max: 1000, confidence: 'estimate', sources: ['gb_office_refurb'], note: 'שיפוץ קל. התאמה מלאה ברמה תאגידית יקרה פי 2-4' }),
  guide({ slot: 'equipment.cafe', unit: 'once', min: 16_000, max: 40_000, confidence: 'estimate', sources: ['gb_cafe_guide'] }),
  guide({ slot: 'furniture.cafe', unit: 'once', min: 4000, max: 12_000, confidence: 'estimate', sources: ['gb_cafe_guide'] }),
  guide({ slot: 'stock.shop', unit: 'once', min: 5000, max: 10_000, confidence: 'estimate', sources: ['gb_shop_guide'], note: 'מלאי ראשון לבוטיק קטן' }),

  /* Rent: asking prices, per square foot a year */
  surveyed('gb-shoreditch', 'GBP', { slot: 'rent.shop', unit: 'sqft_year', typical: 40, confidence: 'benchmark', sources: ['gb_shoreditch_listings'] }, MARKET_MONTHS),
  surveyed('gb-camden', 'GBP', { slot: 'rent.shop', unit: 'sqft_year', typical: 56.21, confidence: 'estimate', sources: ['gb_retail_rents'], note: 'ממוצע לרובע, ללא תאריך במקור' }, MARKET_MONTHS),
  surveyed('gb-shoreditch', 'GBP', { slot: 'rent.office', unit: 'sqft_year', min: 50, max: 85, confidence: 'benchmark', sources: ['gb_office_rents'], as_of: '2026-09-30', note: 'גבול עליון: משרד פריים' }, MARKET_MONTHS),
  surveyed('gb-hackney', 'GBP', { slot: 'rent.office', unit: 'sqft_year', min: 35, max: 42.5, confidence: 'benchmark', sources: ['gb_office_rents'], as_of: '2026-09-30' }, MARKET_MONTHS),
  surveyed('gb-city', 'GBP', { slot: 'rent.office', unit: 'sqft_year', typical: 95, confidence: 'benchmark', sources: ['gb_office_rents'], as_of: '2026-09-30', note: 'מחיר פריים; משרד ממוצע זול יותר' }, MARKET_MONTHS),
  surveyed('gb-west-end', 'GBP', { slot: 'rent.office', unit: 'sqft_year', typical: 165, confidence: 'benchmark', sources: ['gb_office_rents'], as_of: '2026-03-31', note: 'מחיר פריים; משרד ממוצע זול יותר' }, MARKET_MONTHS),

  /* Pay */
  londonMarket({ slot: 'wage.cafe', unit: 'fte_hour', min: 13.85, max: 14.8, confidence: 'estimate', sources: ['gb_barista_wages'], note: 'שכר ממודעות דרושים' }),
  londonMarket({ slot: 'wage.shop', unit: 'fte_hour', min: 12.71, typical: 13.34, max: 15.45, confidence: 'benchmark', sources: ['gb_retail_wages', 'gb_living_wage'], note: 'גבול עליון: London Living Wage, וולונטרי' }),
  londonMarket({ slot: 'wage.office', unit: 'fte_year', min: 23_000, typical: 25_781, max: 27_000, confidence: 'estimate', sources: ['gb_office_wages'], note: 'עובדי אדמיניסטרציה; עובד מקצועי משתכר יותר' }),

  /* Running costs */
  guide({ slot: 'utilities.cafe', unit: 'year', min: 3660, max: 7085, confidence: 'estimate', sources: ['gb_energy'], note: 'חשמל וגז לעסק זעיר עד קטן' }),
  ...['shop', 'office'].map((use) =>
    guide({ slot: `utilities.${use}`, unit: 'year', min: 3000, max: 5000, confidence: 'estimate', sources: ['gb_energy'], note: 'חשמל וגז, ממוצע לעסק קטן' }),
  ),
  guide({ slot: 'insurance.cafe', unit: 'year', min: 193.11, typical: 425.6, max: 1541.58, confidence: 'estimate', sources: ['gb_cafe_insurance'], note: 'שלוש הצעות מחיר לדוגמה' }),
  guide({ slot: 'insurance.shop', unit: 'year', min: 193.11, typical: 425.6, max: 1541.58, confidence: 'estimate', sources: ['gb_cafe_insurance'], note: 'לפי הצעות לבתי קפה; לא נמצאו הצעות לחנות' }),
  guide({ slot: 'insurance.office', unit: 'year', min: 400, max: 1200, confidence: 'estimate', sources: ['gb_office_insurance'], note: 'חבות מעבידים ואחריות מקצועית' }),
  guide({ slot: 'accounting.unregistered', unit: 'month', min: 50, max: 125, confidence: 'estimate', sources: ['gb_accountant'] }),
  guide({ slot: 'accounting.registered', unit: 'month', min: 150, max: 400, confidence: 'estimate', sources: ['gb_accountant'] }),
  guide({ slot: 'accounting.company', unit: 'month', min: 150, max: 400, confidence: 'estimate', sources: ['gb_accountant'], note: 'חברה הרשומה ל-VAT' }),
  guide({ slot: 'software.shop', unit: 'month', min: 10, max: 40, confidence: 'estimate', sources: ['gb_shop_guide'] }),
  guide({ slot: 'card_fees', unit: 'revenue_share', min: 0.02, max: 0.03, confidence: 'estimate', sources: ['gb_card_fees'] }),
];

export const UNITED_KINGDOM_CONTRIBUTIONS: readonly ContributionScheme[] = [
  {
    place: country,
    currency: 'GBP',
    rules: [
      { name: 'Employer NIC 15% מעל £5,000 לשנה', rate: 0.15, from: 5000, to: null },
      { name: 'פנסיה 3% על £6,240-£50,270', rate: 0.03, from: 6240, to: 50_270 },
    ],
    allowance: 10_500,
    confidence: 'verified',
    sources: ['gb_employer_rates', 'gb_pension'],
    as_of: COLLECTED,
    ...TAX_YEAR_2026,
    expiry: 'law',
    note: 'המינימום והערך המייצג מניחים זכאות ל-Employment Allowance של £10,500 לשנה; המקסימום בלעדיה',
  },
];

export const UNITED_KINGDOM_RATES: readonly RentBasedTax[] = [
  {
    place: country,
    currency: 'GBP',
    bands: [
      { up_to: 51_000, rate: 0.432, retail_rate: 0.382 },
      { up_to: 500_000, rate: 0.48, retail_rate: 0.43 },
      { up_to: null, rate: 0.508, retail_rate: 0.508 },
    ],
    relief: { full_up_to: 12_000, none_from: 15_000 },
    sources: ['gb_business_rates'],
    as_of: COLLECTED,
    ...TAX_YEAR_2026,
    note: 'Business rates באנגליה, 2026/27. שווי השומה (RV) של הנכס המסוים מופיע באתר ה-VOA; ההקלה לעסק קטן מניחה נכס יחיד',
  },
];

export const UNITED_KINGDOM: Jurisdiction = {
  country: 'GB',
  tax_name: 'VAT',
  tax_status: { rent: 'exempt', insurance: 'exempt', wages: 'out_of_scope', public_fee: 'out_of_scope', payment_fee: 'exempt' },
  tax_note: 'שכירות מסחרית פטורה מ-VAT, אלא אם בעל הנכס בחר להטיל אותו (option to tax).',
  tax_sources: ['gb_vat', 'gb_vat_property'],
  full_time: { weekly: 37.5 },
  forms: [
    {
      form: 'unregistered',
      label: 'Sole trader, לא רשום ל-VAT',
      summary: 'מקביל לעוסק פטור: ה-VAT על ההוצאות הוא עלות.',
      recovers_tax: false,
      ceiling: { amount: 90_000, currency: 'GBP', source: 'gb_vat', as_of: COLLECTED, valid_until: null },
    },
    { form: 'registered', label: 'Sole trader, רשום ל-VAT', summary: 'מקביל לעוסק מורשה: מנכה VAT תשומות.', recovers_tax: true, ceiling: null },
    { form: 'company', label: 'חברה (Ltd), רשומה ל-VAT', summary: 'חברה בערבון מוגבל. מנכה VAT תשומות; נוספות אגרות Companies House.', recovers_tax: true, ceiling: null },
  ],
};
