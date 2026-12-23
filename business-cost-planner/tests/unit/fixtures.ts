import type { ComputeInput } from '../../src/engine/compute.ts';
import { ratio } from '../../src/engine/ratio.ts';
import type { Datum, ItemDefinition, Jurisdiction, PlaceRef, ReferenceData, TransferableRange } from '../../src/engine/reference.ts';
import type { LookupContext } from '../../src/engine/resolve.ts';
import type { LocationSelection, Override, Scenario } from '../../src/engine/schema.ts';

/** A tiny world: two countries, one city with two districts, round numbers. */
export const DISTRICT: PlaceRef = { id: 'aa-city-one', scope: 'neighborhood', name: 'One' };
export const OTHER_DISTRICT: PlaceRef = { id: 'aa-city-two', scope: 'neighborhood', name: 'Two' };
export const CITY: PlaceRef = { id: 'aa-city', scope: 'city', name: 'City' };
export const COUNTRY: PlaceRef = { id: 'c-aa', scope: 'country', name: 'Aland' };

export const ASOF = '2026-06-15';

export function datum(entry: Partial<Datum> & Pick<Datum, 'slot'>): Datum {
  return {
    place: COUNTRY.id,
    unit: 'once',
    currency: 'AAA',
    confidence: 'benchmark',
    sources: ['s1'],
    as_of: '2026-01-01',
    valid_until: '2026-12-31',
    expiry: 'review',
    ...entry,
  };
}

export function transferable(entry: Partial<TransferableRange> & Pick<TransferableRange, 'slot' | 'tradable'>): TransferableRange {
  return {
    base_country: 'BB',
    unit: 'once',
    currency: 'BBB',
    sources: ['s2'],
    as_of: '2026-01-01',
    valid_until: '2026-12-31',
    expiry: 'review',
    ...entry,
  };
}

const jurisdiction: Jurisdiction = {
  country: 'AA',
  tax_name: 'VAT',
  tax_status: { rent: 'exempt', wages: 'out_of_scope', public_fee: 'out_of_scope' },
  tax_note: '',
  tax_sources: [],
  full_time: { monthly: 160 },
  forms: [
    {
      form: 'unregistered',
      label: 'Small',
      summary: '',
      recovers_tax: false,
      ceiling: { amount: 100_000, currency: 'AAA', source: 's1', as_of: '2026-01-01', valid_until: null },
    },
    { form: 'registered', label: 'Registered', summary: '', recovers_tax: true, ceiling: null },
    { form: 'company', label: 'Company', summary: '', recovers_tax: true, ceiling: null },
  ],
};

export function reference(overrides: Partial<ReferenceData> = {}): ReferenceData {
  return {
    sources: {
      s1: { title: 'Source one', url: 'https://one.example/', kind: 'official' },
      s2: { title: 'Source two', url: 'https://two.example/', kind: 'guide' },
    },
    data: [],
    transferable: [],
    contributions: [],
    rent_based_taxes: [],
    hints: [],
    countries: {
      AA: { currency: 'AAA', price_level: 0.5, price_year: '2025' },
      BB: { currency: 'BBB', price_level: 1, price_year: '2025' },
      CC: { currency: 'CCC', price_level: null, price_year: null },
    },
    fx: { base: 'BBB', as_of: '2026-06-14', rates: { BBB: 1, AAA: 4, CCC: 10, JPY: 150 } },
    jurisdiction: () => jurisdiction,
    children: (id) => (id === CITY.id ? [DISTRICT, OTHER_DISTRICT] : []),
    ...overrides,
  };
}

export function context(overrides: Partial<LookupContext> = {}): LookupContext {
  return {
    reference: reference(),
    chain: [DISTRICT, CITY, COUNTRY],
    nearby: [],
    country: 'AA',
    asOf: ASOF,
    area: ratio(100),
    hoursPerMonth: ratio(160),
    fxOverrides: [],
    ...overrides,
  };
}

export const LOCATION: LocationSelection = {
  kind: 'point',
  label: 'One, City',
  address: null,
  address_verified: false,
  lat: 10,
  lon: 20,
  radius_m: null,
  country: 'AA',
  place_id: DISTRICT.id,
  precision: 'exact_address',
};

export function scenario(overrides: Partial<Scenario> = {}): Scenario {
  return {
    id: 's1',
    location: LOCATION,
    legal_form: 'registered',
    drivers: { area_m2: 100, staff_fte: 2, monthly_revenue: null },
    plan: { deposit_months: 0, reserve_months: 0, contingency_pct: 0 },
    vat_pct: null,
    overrides: {},
    custom_items: [],
    ...overrides,
  };
}

export function item(entry: Partial<ItemDefinition> & Pick<ItemDefinition, 'id' | 'rule'>): ItemDefinition {
  return { name: entry.id, category: 'capex', group: 'group', tax_class: 'goods', about: '', ...entry };
}

export function manual(amount: number, overrides: Partial<Override> = {}): Override {
  return { mode: 'total', amount, note: '', edited_on: ASOF, ...overrides };
}

export function input(items: readonly ItemDefinition[], overrides: Partial<ComputeInput> = {}): ComputeInput {
  return {
    scenario: scenario(),
    business: { id: 'test', name: 'Test', summary: '', items, defaults: { area_m2: 100, staff_fte: 2 } },
    reference: reference(),
    chain: [DISTRICT, CITY, COUNTRY],
    nearby: [],
    asOf: ASOF,
    currency: null,
    fxOverrides: [],
    ...overrides,
  };
}
