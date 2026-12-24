import * as z from 'zod';
import { isIsoDate } from './dates.ts';
import { isCurrencyCode } from './money.ts';

// Zod can compile validators with `new Function`; the page's CSP forbids that.
z.config({ jitless: true });

/* ---------- Vocabulary ---------- */

export const COST_CATEGORIES = ['capex', 'opex'] as const;
export const LOCATION_SCOPES = [
  'exact_address',
  'radius_zone',
  'neighborhood',
  'city',
  'region',
  'country',
  'global',
] as const;
export const CONFIDENCE_LEVELS = ['verified', 'benchmark', 'estimate', 'unknown'] as const;
export const LEGAL_FORMS = ['unregistered', 'registered', 'company'] as const;
export const TAX_CLASSES = [
  'goods',
  'resale_goods',
  'construction',
  'services',
  'rent',
  'utilities',
  'insurance',
  'wages',
  'public_fee',
  'payment_fee',
  /** Outside sales tax everywhere: an owner's draw, a loan repayment. */
  'untaxed',
] as const;

export const CostCategory = z.enum(COST_CATEGORIES);
export const LocationScope = z.enum(LOCATION_SCOPES);
export const Confidence = z.enum(CONFIDENCE_LEVELS);
export const LegalForm = z.enum(LEGAL_FORMS);
export const TaxClass = z.enum(TAX_CLASSES);

export type CostCategory = z.infer<typeof CostCategory>;
export type LocationScope = z.infer<typeof LocationScope>;
export type Confidence = z.infer<typeof Confidence>;
export type LegalForm = z.infer<typeof LegalForm>;
export type TaxClass = z.infer<typeof TaxClass>;

/* ---------- Primitives ---------- */

export const IsoDate = z.string().refine(isIsoDate, 'Not a calendar date (YYYY-MM-DD)');
export const CurrencyCode = z.string().refine(isCurrencyCode, 'Not an ISO 4217 code');
export const CountryCode = z.string().regex(/^[A-Z]{2}$/, 'Not an ISO 3166-1 alpha-2 code');
const Latitude = z.number().min(-90).max(90);
const Longitude = z.number().min(-180).max(180);
/** Smaller fractions carry no meaning here, and denormals such as 5e-324 only slow exact arithmetic down. */
const isMeaningful = (value: number): boolean => value === 0 || Math.abs(value) >= 1e-6;
const Amount = z.number().nonnegative().max(1e14).refine(isMeaningful, 'Too small');

// Control characters, and the invisible bidi marks that could disguise a text in RTL.
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g;

/** Free text typed by the user: bounded, single line, without invisible characters. */
export function cleanText(value: string, maxLength: number): string {
  const text = value.replace(UNSAFE_CHARACTERS, ' ').replaceAll(/ {2,}/g, ' ').trim();
  // A cut may leave a space or half a character at the end. Without them, cleaning twice changes nothing.
  return text.slice(0, maxLength).replace(/[\s\ud800-\udbff]+$/, '');
}

export const TEXT_LIMITS = { name: 80, label: 160, note: 300 } as const;
const text = (max: number): z.ZodType<string> =>
  z.string().max(max).refine((value) => value === cleanText(value, max), 'Contains control characters');

/* ---------- The cost item (output of the engine) ---------- */

export const ResolvedLocation = z.strictObject({
  label: z.string(),
  address: z.string().nullable(),
  lat: Latitude,
  lon: Longitude,
  radius_m: z.number().positive().nullable(),
  neighborhood: z.string().nullable(),
  city: z.string().nullable(),
  region: z.string().nullable(),
  country_code: CountryCode,
  country_name: z.string(),
  currency: CurrencyCode,
});
export type ResolvedLocation = z.infer<typeof ResolvedLocation>;

export const TaxTreatment = z.strictObject({
  class: TaxClass,
  /** standard: the tax is added on top; exempt/out_of_scope: none; unknown: the local rate is missing. */
  status: z.enum(['standard', 'exempt', 'out_of_scope', 'unknown']),
  tax_name: z.string(),
  rate: z.number().min(0).max(1).nullable(),
  /** True when the business deducts the tax, so it is a cash-flow item and not a cost. */
  recoverable: z.boolean(),
});
export type TaxTreatment = z.infer<typeof TaxTreatment>;

export const CostItem = z
  .strictObject({
    id: z.string().min(1),
    name: z.string().min(1),
    category: CostCategory,
    /** Net amounts in major units of `currency`: once for capex, per month for opex. */
    min_value: Amount.nullable(),
    typical_value: Amount.nullable(),
    max_value: Amount.nullable(),
    currency: CurrencyCode,
    location_scope: LocationScope,
    resolved_location: ResolvedLocation,
    confidence: Confidence,
    source_url_or_ref: z.string().nullable(),
    as_of_date: IsoDate.nullable(),
    tax_treatment: TaxTreatment,

    /** Which layer supplied the value: sourced data, an estimate, the user, or nobody. */
    layer: z.enum(['reference', 'estimate', 'manual', 'none']),
    group: z.string(),
    valid_from: IsoDate.nullable(),
    valid_until: IsoDate.nullable(),
    validity: z.enum(['current', 'expiring', 'expired', 'not_yet', 'undated']),
    data_place: z.string().nullable(),
    method: z.string().nullable(),
    note: z.string().nullable(),
  })
  .superRefine((item, context) => {
    const { min_value: min, typical_value: typical, max_value: max } = item;
    const known = [min, typical, max].filter((value) => value !== null).length;
    const issue = (message: string, path: string): void => {
      context.addIssue({ code: 'custom', message, path: [path] });
    };
    if (known !== 0 && known !== 3) issue('min, typical and max must be all known or all unknown', 'typical_value');
    if (min !== null && typical !== null && max !== null && !(min <= typical && typical <= max)) {
      issue('Expected min <= typical <= max', 'typical_value');
    }
    if ((item.confidence === 'unknown') !== (known === 0)) issue('unknown means no value, and only that', 'confidence');
    if ((item.layer === 'none') !== (known === 0)) issue('A value needs a layer', 'layer');
    if (item.confidence === 'verified' || item.confidence === 'benchmark') {
      if (item.source_url_or_ref === null) issue('Sourced data needs a source', 'source_url_or_ref');
      if (item.as_of_date === null) issue('Sourced data needs a date', 'as_of_date');
    }
    if (item.tax_treatment.status === 'standard' && item.tax_treatment.rate === null) {
      issue('A taxable item needs a rate', 'tax_treatment');
    }
  });
export type CostItem = z.infer<typeof CostItem>;

/* ---------- What the user enters ---------- */

export const LIMITS = {
  area_m2: { min: 1, max: 20_000 },
  staff_fte: { min: 0, max: 500 },
  monthly_revenue: { min: 0, max: 1e13 },
  deposit_months: { min: 0, max: 24 },
  reserve_months: { min: 0, max: 36 },
  contingency_pct: { min: 0, max: 100 },
  radius_m: { min: 50, max: 50_000 },
  vat_pct: { min: 0, max: 40 },
  custom_items: 30,
  scenarios: 3,
} as const;

const between = (range: { min: number; max: number }): z.ZodNumber =>
  z.number().min(range.min).max(range.max).refine(isMeaningful, 'Too small');
const Identifier = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/);
/** Keys such as __proto__ never match, because an identifier starts with a letter or digit. */
const itemMap = <T extends z.ZodType>(value: T): z.ZodRecord<typeof Identifier, T> => z.record(Identifier, value);

export const LocationSelection = z.strictObject({
  /** place: chosen by name; point: map or coordinates; address: typed text. */
  kind: z.enum(['place', 'point', 'address']),
  label: text(TEXT_LIMITS.label),
  address: text(TEXT_LIMITS.label).nullable(),
  /** True only when a geocoding service placed the address. */
  address_verified: z.boolean(),
  lat: Latitude,
  lon: Longitude,
  radius_m: between(LIMITS.radius_m).nullable(),
  country: CountryCode,
  /** Finest known place around the point; its parents supply the fallback levels. */
  place_id: Identifier.nullable(),
  /** Finest level that the selection itself expresses. */
  precision: LocationScope.exclude(['global']),
});
export type LocationSelection = z.infer<typeof LocationSelection>;

export const Override = z.strictObject({
  /** What the amount is for: the whole line, or one unit, so that the line still follows area, staff or revenue. */
  per: z.enum(['total', 'area', 'staff', 'revenue']),
  /** In local currency; a percentage when it is per revenue. */
  amount: Amount,
  note: text(TEXT_LIMITS.note),
  edited_on: IsoDate,
});
export type Override = z.infer<typeof Override>;

export const CustomItem = z.strictObject({
  id: z.string().regex(/^custom-[a-z0-9]{1,24}$/),
  name: text(TEXT_LIMITS.name),
  category: CostCategory,
  tax_class: TaxClass,
});
export type CustomItem = z.infer<typeof CustomItem>;

export const Scenario = z.strictObject({
  id: Identifier,
  location: LocationSelection,
  legal_form: LegalForm,
  drivers: z.strictObject({
    area_m2: between(LIMITS.area_m2),
    staff_fte: between(LIMITS.staff_fte),
    monthly_revenue: between(LIMITS.monthly_revenue).nullable(),
  }),
  plan: z.strictObject({
    deposit_months: between(LIMITS.deposit_months),
    reserve_months: between(LIMITS.reserve_months),
    contingency_pct: between(LIMITS.contingency_pct),
  }),
  /** Tax rate typed by the user, in percent, when the table has none or it changed. */
  vat_pct: between(LIMITS.vat_pct).nullable(),
  overrides: itemMap(Override),
  custom_items: z.array(CustomItem).max(LIMITS.custom_items),
});
export type Scenario = z.infer<typeof Scenario>;

export const FxOverride = z.strictObject({
  from: CurrencyCode,
  to: CurrencyCode,
  /** Units of `to` for one unit of `from`. */
  rate: z.number().min(1e-9).max(1e9),
});
export type FxOverride = z.infer<typeof FxOverride>;
