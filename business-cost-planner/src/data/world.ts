import type { Datum, Jurisdiction, LegalFormInfo } from '../engine/reference.ts';
import { statutory, surveyed } from './define.ts';
import type { SourceId } from './sources.ts';

/**
 * Standard value-added tax rates, in percent. Countries whose rate was not found,
 * or that have no single rate (Brazil, Canada, China), are left out on purpose:
 * the calculator then asks for the rate instead of guessing it.
 */
interface RateTable {
  readonly source: SourceId | null;
  readonly confidence: Datum['confidence'];
  readonly note?: string;
  readonly rates: Readonly<Record<string, number>>;
}

const RATE_TABLES: readonly RateTable[] = [
  {
    source: 'eu_vat',
    confidence: 'verified',
    rates: {
      AT: 20, BE: 21, BG: 20, HR: 25, CY: 19, CZ: 21, DK: 25, EE: 24, FI: 25.5, FR: 20, GR: 24, HU: 27, IE: 23,
      IT: 22, LV: 21, LT: 21, LU: 17, MT: 18, NL: 21, PL: 23, PT: 23, RO: 21, SK: 23, SI: 22, ES: 21, SE: 25,
    },
  },
  {
    source: 'world_vat',
    confidence: 'benchmark',
    rates: {
      AE: 5, AR: 21, AU: 10, CH: 8.1, CL: 19, CO: 19, EG: 14, GE: 18, GH: 15, IN: 18, JP: 10, MA: 20, MX: 16, NG: 7.5,
      NO: 25, NZ: 15, PH: 12, SA: 15, SG: 9, TH: 7, TR: 20, UA: 20, VN: 10, ZA: 15,
    },
  },
  {
    source: 'world_vat_2026',
    confidence: 'benchmark',
    rates: { AL: 20, BD: 15, IS: 24, MD: 20, ME: 21, MK: 18 },
  },
  { source: 'world_vat_live', confidence: 'benchmark', rates: { BA: 17 } },
  { source: 'serbia_vat', confidence: 'benchmark', rates: { RS: 20 } },
  { source: 'africa_vat', confidence: 'benchmark', rates: { DZ: 19, ET: 15, KE: 16 } },
  { source: 'latin_america_vat', confidence: 'benchmark', rates: { CR: 13, EC: 15, GT: 12, PA: 7, PE: 18, UY: 22 } },
  {
    source: null,
    confidence: 'estimate',
    note: 'השיעור לא אומת מול מקור רשמי',
    rates: { BH: 10, KR: 10, OM: 5, TN: 19, UG: 18, ZM: 16 },
  },
];

const VAT_RATES: readonly Datum[] = RATE_TABLES.flatMap(({ source, confidence, note, rates }) =>
  Object.entries(rates).map(([code, percent]) =>
    surveyed(`c-${code.toLowerCase()}`, 'XXX', {
      slot: 'tax_rate',
      unit: 'rate',
      typical: Math.round(percent * 10) / 1000,
      confidence,
      sources: source ? [source] : [],
      ...(note === undefined ? {} : { note }),
    }),
  ),
);

/**
 * Statutory minimum wages, euros a month (Eurostat, spread over twelve payments).
 * They never replace a missing wage; the interface only quotes them beside the empty line.
 */
const MINIMUM_WAGES: readonly (readonly [country: string, amount: number, from: string])[] = [
  ['bg', 620, '2026-01-01'],
  ['cy', 1088, '2026-01-01'],
  ['es', 1381, '2025-01-01'],
  ['fr', 1867, '2026-07-01'],
  ['gr', 1027, '2026-01-01'],
  ['hr', 1050, '2026-01-01'],
  ['ie', 2391, '2026-01-01'],
  ['lu', 2771, '2026-07-01'],
  ['lv', 780, '2026-01-01'],
  ['pt', 1073, '2026-01-01'],
];

export const WORLD_DATA: readonly Datum[] = [
  ...VAT_RATES,
  ...MINIMUM_WAGES.map(([country, amount, from]) =>
    statutory(`c-${country}`, 'EUR', {
      slot: 'min_wage',
      unit: 'fte_month',
      typical: amount,
      confidence: 'verified',
      sources: ['eu_min_wages'],
      as_of: from,
      valid_from: from,
      valid_until: '2026-12-31',
    }),
  ),
];

/* ---------- Legal forms and tax rules where no local profile exists ---------- */

const GENERIC_FORMS: readonly LegalFormInfo[] = [
  {
    form: 'unregistered',
    label: 'עצמאי, לא רשום למע"מ',
    summary: 'מקביל לעוסק פטור: המע"מ על ההוצאות הוא עלות. יש לבדוק אם המעמד קיים במדינה ומהי תקרת המחזור.',
    recovers_tax: false,
    ceiling: null,
  },
  {
    form: 'registered',
    label: 'עצמאי, רשום למע"מ',
    summary: 'מקביל לעוסק מורשה: מנכה את המע"מ על ההוצאות.',
    recovers_tax: true,
    ceiling: null,
  },
  {
    form: 'company',
    label: 'חברה בערבון מוגבל',
    summary: 'מנכה את המע"מ על ההוצאות. אגרות הרישום תלויות במדינה.',
    recovers_tax: true,
    ceiling: null,
  },
];

const EU_MEMBERS: ReadonlySet<string> = new Set([...Object.keys(RATE_TABLES[0]?.rates ?? {}), 'DE']);

const TAX_NAMES: Readonly<Record<string, string>> = {
  AU: 'GST', CA: 'GST/HST', IN: 'GST', JP: 'Consumption tax', NZ: 'GST', SG: 'GST',
};

export function genericJurisdiction(country: string): Jurisdiction {
  const inEu = EU_MEMBERS.has(country);
  return {
    country,
    tax_name: TAX_NAMES[country] ?? 'מע"מ (VAT)',
    tax_status: {
      wages: 'out_of_scope',
      public_fee: 'out_of_scope',
      insurance: 'exempt',
      payment_fee: 'exempt',
      ...(inEu ? { rent: 'exempt' } : {}),
    },
    tax_note: inEu
      ? 'לפי דירקטיבת המע"מ של האיחוד, שכירות וביטוח פטורים; מדינות רבות מאפשרות לבעל הנכס לבחור בחיוב.'
      : 'ברירת מחדל שלא נבדקה במדינה הזאת: כל ההוצאות חייבות, חוץ משכר, ביטוח, עמלות תשלום ואגרות.',
    tax_sources: inEu ? ['eu_vat', 'eu_vat_exemptions'] : [],
    forms: GENERIC_FORMS,
    full_time: { weekly: 40 },
  };
}
