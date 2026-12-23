import type { ContributionRule, ContributionScheme, Datum, Jurisdiction } from '../engine/reference.ts';
import { COLLECTED, MARKET_MONTHS, statutory, surveyed } from './define.ts';

const country = 'c-us';
const newYorkState = 'us-ny';
const newYorkCity = 'us-nyc';
const brooklyn = 'us-nyc-bk';
const manhattan = 'us-nyc-mn';
const williamsburg = 'us-nyc-wb';
const greenpoint = 'us-nyc-gp';

const YEAR_2026 = { valid_from: '2026-01-01', valid_until: '2026-12-31' } as const;
const YEAR_2027 = { valid_from: '2027-01-01', valid_until: '2027-12-31' } as const;

const cityLaw = (entry: Parameters<typeof statutory>[2]): Datum => statutory(newYorkCity, 'USD', entry);
const cityMarket = (entry: Parameters<typeof surveyed>[2]): Datum => surveyed(newYorkCity, 'USD', entry, MARKET_MONTHS);
const guide = (entry: Parameters<typeof surveyed>[2]): Datum => surveyed(country, 'USD', entry);
const rent = (place: string, entry: Parameters<typeof surveyed>[2]): Datum => surveyed(place, 'USD', entry, MARKET_MONTHS);

export const UNITED_STATES_DATA: readonly Datum[] = [
  cityLaw({ slot: 'tax_rate', unit: 'rate', typical: 0.08875, confidence: 'benchmark', sources: ['us_sales_tax'], valid_until: null, note: 'מס מדינה, עיר ו-MCTD יחד' }),
  cityLaw({ slot: 'min_wage', unit: 'fte_hour', typical: 17, confidence: 'verified', sources: ['us_min_wage'], valid_from: '2026-01-01', valid_until: '2027-12-31' }),

  /* Registration and licensing */
  ...['unregistered', 'registered'].flatMap((form) => [
    statutory(brooklyn, 'USD', { slot: `registration.${form}`, unit: 'once', typical: 120, confidence: 'verified', sources: ['us_business_certificate'], valid_until: null, note: 'Business certificate (DBA), Kings County' }),
    statutory(manhattan, 'USD', { slot: `registration.${form}`, unit: 'once', typical: 100, confidence: 'verified', sources: ['us_business_certificate'], valid_until: null, note: 'Business certificate (DBA), New York County' }),
  ]),
  statutory(newYorkState, 'USD', { slot: 'registration.company', unit: 'once', min: 1450, max: 2250, confidence: 'benchmark', sources: ['us_llc'], valid_until: null, note: 'רישום 200, תצהיר פרסום 50 ופרסום בשני עיתונים 1,200-2,000' }),
  cityLaw({ slot: 'annual_fee.cafe', unit: 'year', typical: 280, confidence: 'verified', sources: ['us_food_permit'], valid_until: null, note: 'היתר שנתי לעסק מזון. היתרים נוספים (אלכוהול, ישיבה בחוץ) בנפרד' }),

  /* Rent: asking prices, per square foot a year */
  rent(williamsburg, { slot: 'rent.shop', unit: 'sqft_year', min: 280, max: 450, confidence: 'benchmark', sources: ['us_rent_williamsburg'], as_of: '2026-11-30', note: 'ממוצעי ביקוש בשני צירים ראשיים. ברחובות צדדיים זול יותר' }),
  rent(greenpoint, { slot: 'rent.shop', unit: 'sqft_year', min: 80, max: 85, confidence: 'benchmark', sources: ['us_rent_greenpoint'], as_of: '2026-11-20', note: 'ממוצעי ביקוש בשני צירים מסחריים' }),
  rent(brooklyn, { slot: 'rent.shop', unit: 'sqft_year', min: 80, max: 200, confidence: 'benchmark', sources: ['us_rent_brooklyn'], note: 'ממוצעי ביקוש לפי ציר מסחרי' }),
  rent(brooklyn, { slot: 'rent.office', unit: 'sqft_year', min: 39.23, typical: 48.68, max: 51.29, confidence: 'benchmark', sources: ['us_office_rents', 'us_office_rents_2'], as_of: '2026-09-30', note: 'ממוצעי ביקוש של שלוש חברות תיווך' }),
  rent(manhattan, { slot: 'rent.office', unit: 'sqft_year', min: 72.03, typical: 82.14, max: 85.08, confidence: 'benchmark', sources: ['us_office_rents', 'us_office_rents_2'], as_of: '2026-09-30', note: 'ממוצעי ביקוש של שלוש חברות תיווך' }),

  /* Pay */
  cityMarket({ slot: 'wage.cafe', unit: 'fte_hour', min: 17, typical: 17.03, max: 18.4, confidence: 'benchmark', sources: ['us_barista_wages'], note: 'חציון BLS לעיר, לא כולל טיפים' }),
  cityMarket({ slot: 'wage.shop', unit: 'fte_hour', typical: 18.4, confidence: 'estimate', sources: [], note: 'חציון למוכרים במטרופולין ניו יורק ממקור משני; יש לאמת מול BLS' }),
  cityMarket({ slot: 'wage.office', unit: 'fte_year', typical: 51_440, confidence: 'estimate', sources: ['us_office_wages'], note: 'עובדי אדמיניסטרציה; עובד מקצועי משתכר יותר' }),

  /* Running costs */
  guide({ slot: 'utilities.cafe', unit: 'sqft_year', min: 4.7, max: 6.75, confidence: 'estimate', sources: ['us_electricity'], note: 'חשמל בלבד, ללא גז ומים' }),
  guide({ slot: 'utilities.shop', unit: 'sqft_year', min: 1.6, max: 2, confidence: 'estimate', sources: ['us_electricity'], note: 'חשמל בלבד, ללא גז ומים' }),
  guide({ slot: 'utilities.office', unit: 'sqft_year', min: 1.9, max: 2.15, confidence: 'estimate', sources: ['us_electricity'], note: 'חשמל בלבד, ללא גז ומים' }),
  guide({ slot: 'insurance.cafe', unit: 'month', min: 150, max: 500, confidence: 'estimate', sources: ['us_cafe_insurance'] }),
  ...['unregistered', 'registered', 'company'].map((form) =>
    guide({ slot: `accounting.${form}`, unit: 'month', min: 300, max: 800, confidence: 'estimate', sources: ['us_bookkeeping'], note: 'הנהלת חשבונות; דוח שנתי בנפרד' }),
  ),
  guide({ slot: 'card_fees', unit: 'revenue_share', min: 0.015, max: 0.035, confidence: 'estimate', sources: ['us_card_fees'] }),
];

const federal = (wageBase: number): readonly ContributionRule[] => [
  { name: `Social Security 6.2% עד ${wageBase.toLocaleString('en-US')} לשנה`, rate: 0.062, from: 0, to: wageBase },
  { name: 'Medicare 1.45%', rate: 0.0145, from: 0, to: null },
  { name: 'FUTA 0.6% על 7,000 הראשונים', rate: 0.006, from: 0, to: 7000 },
];
const NEW_YORK_UNEMPLOYMENT: ContributionRule = {
  name: 'ביטוח אבטלה NY 4.1% על 17,600 הראשונים (מעסיק חדש)',
  rate: 0.041,
  from: 0,
  to: 17_600,
};

const NOT_INCLUDED = 'לא כולל ביטוח תאונות עבודה, ביטוח נכות ומס MTA';

function schemes(wageBase: number, period: { valid_from: string; valid_until: string }, stateIsFinal: boolean): ContributionScheme[] {
  const common = { currency: 'USD', allowance: 0, as_of: COLLECTED, ...period, expiry: 'law' } as const;
  return [
    {
      ...common,
      place: newYorkState,
      rules: [...federal(wageBase), NEW_YORK_UNEMPLOYMENT],
      confidence: stateIsFinal ? 'verified' : 'benchmark',
      sources: ['us_social_security', 'us_unemployment'],
      note: stateIsFinal ? NOT_INCLUDED : `ביטוח האבטלה מחושב לפי 2026; יש לוודא את הבסיס לשנת 2027. ${NOT_INCLUDED}`,
    },
    {
      ...common,
      place: country,
      rules: federal(wageBase),
      confidence: 'benchmark',
      sources: ['us_social_security'],
      note: 'מסים פדרליים בלבד. ביטוח האבטלה של המדינה (state) אינו כלול ויש להוסיפו',
    },
  ];
}

export const UNITED_STATES_CONTRIBUTIONS: readonly ContributionScheme[] = [
  ...schemes(184_500, YEAR_2026, true),
  ...schemes(192_300, YEAR_2027, false),
];

export const UNITED_STATES: Jurisdiction = {
  country: 'US',
  tax_name: 'Sales tax',
  tax_status: {
    rent: 'out_of_scope',
    insurance: 'out_of_scope',
    wages: 'out_of_scope',
    public_fee: 'out_of_scope',
    payment_fee: 'out_of_scope',
    services: 'out_of_scope',
    // Goods for resale are bought with a resale certificate; improvements to the building with form ST-124.
    resale_goods: 'exempt',
    construction: 'exempt',
  },
  tax_note:
    'אין מע"מ: Sales tax על רכישות הוא עלות סופית. שיפור הון ומלאי למכירה פטורים בניו יורק בכפוף לטפסים; שירותים מסוימים כן חייבים.',
  tax_sources: ['us_sales_tax', 'us_capital_improvements'],
  full_time: { weekly: 40 },
  forms: [
    { form: 'unregistered', label: 'Sole proprietor', summary: 'עסק אישי ללא ישות נפרדת. Sales tax על רכישות הוא עלות.', recovers_tax: false, ceiling: null },
    { form: 'company', label: 'LLC', summary: 'ישות נפרדת בערבון מוגבל. Sales tax על רכישות הוא עלות.', recovers_tax: false, ceiling: null },
  ],
};
