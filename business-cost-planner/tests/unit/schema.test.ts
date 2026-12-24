import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CostItem, LocationSelection, Override, Scenario, cleanText } from '../../src/engine/schema.ts';
import { ASOF, LOCATION, manual, scenario } from './fixtures.ts';

const accepts = (schema: { safeParse: (value: unknown) => { success: boolean } }, value: unknown): boolean =>
  schema.safeParse(value).success;

const validItem = {
  id: 'rent',
  name: 'Rent',
  category: 'opex',
  min_value: 1,
  typical_value: 2,
  max_value: 3,
  currency: 'ILS',
  location_scope: 'city',
  resolved_location: {
    label: 'x', address: null, lat: 1, lon: 2, radius_m: null, neighborhood: null, city: null, region: null,
    country_code: 'IL', country_name: 'x', currency: 'ILS',
  },
  confidence: 'benchmark',
  source_url_or_ref: 'https://one.example/',
  as_of_date: '2026-01-01',
  tax_treatment: { class: 'rent', status: 'standard', tax_name: 'VAT', rate: 0.18, recoverable: true },
  layer: 'reference',
  group: 'g',
  valid_from: null,
  valid_until: null,
  validity: 'undated',
  data_place: null,
  method: null,
  note: null,
};

describe('cost items', () => {
  it('accepts a complete record', () => {
    expect(accepts(CostItem, validItem)).toBe(true);
  });

  it.each([
    ['a missing field', { source_url_or_ref: undefined }],
    ['an unknown field', { extra: 1 }],
    ['a range out of order', { min_value: 5 }],
    ['a partial range', { max_value: null }],
    ['a negative amount', { min_value: -1 }],
    ['NaN', { typical_value: Number.NaN }],
    ['Infinity', { max_value: Number.POSITIVE_INFINITY }],
    ['sourced data without a source', { source_url_or_ref: null }],
    ['sourced data without a date', { as_of_date: null }],
    ['an unknown value that has a number', { confidence: 'unknown' }],
    ['a taxable item without a rate', { tax_treatment: { ...validItem.tax_treatment, rate: null } }],
    ['a scope outside the list', { location_scope: 'planet' }],
    ['an impossible date', { as_of_date: '2026-02-30' }],
  ])('rejects %s', (_, change) => {
    expect(accepts(CostItem, { ...validItem, ...change })).toBe(false);
  });

  it('accepts an empty record only when it says so', () => {
    const empty = { min_value: null, typical_value: null, max_value: null, source_url_or_ref: null, as_of_date: null };
    expect(accepts(CostItem, { ...validItem, ...empty, confidence: 'unknown', layer: 'none' })).toBe(true);
    expect(accepts(CostItem, { ...validItem, ...empty, confidence: 'estimate', layer: 'estimate' })).toBe(false);
  });
});

describe('user input', () => {
  it('accepts a plain scenario', () => {
    expect(accepts(Scenario, scenario({ overrides: { rent: manual(100) } }))).toBe(true);
  });

  it.each([
    ['no area', { drivers: { area_m2: 0, staff_fte: 1, monthly_revenue: null } }],
    ['a huge area', { drivers: { area_m2: 1e9, staff_fte: 1, monthly_revenue: null } }],
    ['negative staff', { drivers: { area_m2: 10, staff_fte: -1, monthly_revenue: null } }],
    ['NaN revenue', { drivers: { area_m2: 10, staff_fte: 1, monthly_revenue: Number.NaN } }],
    ['text instead of a number', { drivers: { area_m2: '10', staff_fte: 1, monthly_revenue: null } }],
    ['a tax rate of 41%', { vat_pct: 41 }],
    ['an unknown legal form', { legal_form: 'pirate' }],
  ])('rejects %s', (_, change) => {
    expect(accepts(Scenario, { ...scenario(), ...change })).toBe(false);
  });

  it('lets no key reach the prototype', () => {
    const hostile = JSON.parse(`{"__proto__": ${JSON.stringify(manual(1))}, "rent": ${JSON.stringify(manual(2))}}`) as unknown;
    const parsed = Scenario.parse({ ...scenario(), overrides: hostile });
    expect(Object.keys(parsed.overrides)).toEqual(['rent']);
    expect(Object.getPrototypeOf(parsed.overrides)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>)['amount']).toBeUndefined();
    for (const key of ['Rent', '_x', '', 'a b', 'x'.repeat(65)]) {
      expect(accepts(Scenario, { ...scenario(), overrides: { [key]: manual(1) } })).toBe(false);
    }
  });

  it('rejects amounts and coordinates out of range', () => {
    expect(accepts(Override, manual(-1))).toBe(false);
    expect(accepts(Override, manual(1e15))).toBe(false);
    expect(accepts(Override, manual(5e-324))).toBe(false);
    expect(accepts(LocationSelection, { ...LOCATION, lat: 91 })).toBe(false);
    expect(accepts(LocationSelection, { ...LOCATION, lon: 181 })).toBe(false);
    expect(accepts(LocationSelection, { ...LOCATION, radius_m: 0 })).toBe(false);
    expect(accepts(LocationSelection, { ...LOCATION, precision: 'global' })).toBe(false);
  });

  it('strips control and bidi characters from free text, and keeps the rest as typed', () => {
    expect(cleanText('  a\u0000b\u202Ec\n d  ', 50)).toBe('a b c d');
    expect(cleanText('<img src=x onerror=alert(1)>', 50)).toBe('<img src=x onerror=alert(1)>');
    expect(cleanText('x'.repeat(500), 80)).toHaveLength(80);
    expect(accepts(Override, manual(1, { note: 'a\u202Eb' }))).toBe(false);
    expect(accepts(Override, { ...manual(1), edited_on: ASOF.replaceAll('-', '/') })).toBe(false);
  });

  it('cleans text once and for all, or a saved plan could not be opened again', async () => {
    expect(cleanText(`${'x'.repeat(79)} tail`, 80)).toBe('x'.repeat(79));
    expect(cleanText('abc😀', 4)).toBe('abc');
    await fc.assert(
      fc.property(fc.string({ unit: fc.constantFrom('a', ' ', '\u00a0', '\u200e', '\n', '😀', '\ud83d', 'ש') }), fc.integer({ min: 1, max: 12 }), (text, max) => {
        const once = cleanText(text, max);
        expect(once.length).toBeLessThanOrEqual(max);
        expect(cleanText(once, max)).toBe(once);
      }),
    );
  });
});
