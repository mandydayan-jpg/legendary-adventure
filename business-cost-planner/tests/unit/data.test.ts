import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BUSINESSES } from '../../src/data/businesses.ts';
import { addMonths } from '../../src/data/define.ts';
import { COUNTRY_CODES, PROFILED_COUNTRIES, REFERENCE } from '../../src/data/index.ts';
import { computeScenario, type ScenarioResult } from '../../src/engine/compute.ts';
import { daysBetween, isIsoDate } from '../../src/engine/dates.ts';
import { minorDigits } from '../../src/engine/money.ts';
import type { Datum } from '../../src/engine/reference.ts';
import { publishedRange } from '../../src/engine/resolve.ts';
import { compare } from '../../src/engine/ratio.ts';
import { CostItem, LEGAL_FORMS, LIMITS, type Scenario } from '../../src/engine/schema.ts';
import { countryName } from '../../src/geo/names.ts';
import { curatedPlaces } from '../../src/geo/places.ts';
import { createPlaceSearch } from '../../src/geo/search.ts';
import { chainFor, nearbyFor, selectPlace } from '../../src/geo/selection.ts';

const placeIds = new Set([
  ...curatedPlaces().map((place) => place.id),
  ...COUNTRY_CODES.map((code) => `c-${code.toLowerCase()}`),
]);
const TODAY = '2026-12-23';
const label = (entry: Datum): string => `${entry.slot} @ ${entry.place} from ${entry.valid_from ?? '-'}`;

const usedSlots = new Set(
  BUSINESSES.flatMap(({ items }) => items).flatMap(({ rule }) => {
    if (rule.kind === 'contributions') return [];
    if (rule.kind !== 'lookup') return [rule.slot];
    const own = rule.by_form ? LEGAL_FORMS.map((form) => `${rule.slot}.${form}`) : [rule.slot];
    return rule.fallback_slot === undefined ? own : [...own, rule.fallback_slot];
  }),
);
const SYSTEM_SLOTS = new Set(['tax_rate', 'min_wage']);

describe('reference data', () => {
  it.each(REFERENCE.data.map((entry) => [label(entry), entry] as const))('%s is well formed', (_, entry) => {
    expect(placeIds.has(entry.place)).toBe(true);
    expect(usedSlots.has(entry.slot) || SYSTEM_SLOTS.has(entry.slot)).toBe(true);
    const { range } = publishedRange(entry);
    expect(compare(range.min, range.typical)).toBeLessThanOrEqual(0);
    expect(compare(range.typical, range.max)).toBeLessThanOrEqual(0);
    expect(compare(range.min, { n: 0n, d: 1n })).toBeGreaterThanOrEqual(0);

    // Nothing may look sourced without a source.
    if (entry.confidence !== 'estimate') expect(entry.sources.length).toBeGreaterThan(0);
    for (const id of entry.sources) expect(REFERENCE.sources[id]).toBeDefined();
    if (entry.confidence === 'verified') {
      expect(entry.sources.some((id) => REFERENCE.sources[id]?.kind === 'official')).toBe(true);
    }

    expect(isIsoDate(entry.as_of)).toBe(true);
    expect(daysBetween(entry.as_of, TODAY)).toBeGreaterThanOrEqual(0);
    if (entry.valid_until !== null) {
      expect(isIsoDate(entry.valid_until)).toBe(true);
      expect(daysBetween(entry.valid_from ?? entry.as_of, entry.valid_until)).toBeGreaterThan(0);
    }
  });

  it('has one version of each value for any date', () => {
    const clashes: string[] = [];
    for (const [index, a] of REFERENCE.data.entries()) {
      for (const b of REFERENCE.data.slice(index + 1)) {
        if (a.slot !== b.slot || a.place !== b.place) continue;
        const sameSize = a.area_up_to === b.area_up_to && a.area_above === b.area_above;
        const overlap =
          (a.valid_until === null || (b.valid_from ?? '') <= a.valid_until) &&
          (b.valid_until === null || (a.valid_from ?? '') <= b.valid_until);
        if (sameSize && overlap) clashes.push(`${label(a)} / ${label(b)}`);
      }
    }
    expect(clashes).toEqual([]);
  });

  it('links every source over https, and uses every one of them', () => {
    const jurisdictions = COUNTRY_CODES.map((code) => REFERENCE.jurisdiction(code));
    const used = new Set([
      ...[...REFERENCE.data, ...REFERENCE.transferable, ...REFERENCE.contributions, ...REFERENCE.rent_based_taxes, ...REFERENCE.hints].flatMap(
        (entry) => entry.sources,
      ),
      ...jurisdictions.flatMap((entry) => [...entry.tax_sources, ...entry.forms.flatMap((form) => form.ceiling?.source ?? [])]),
      'exchange_rates', 'exchange_rates_check', 'price_levels',
    ]);
    for (const [id, source] of Object.entries(REFERENCE.sources)) {
      expect(new URL(source.url).protocol).toBe('https:');
      expect(source.title).not.toBe('');
      expect(used).toContain(id);
    }
    for (const id of used) expect(REFERENCE.sources[id]).toBeDefined();
  });

  it('never carries laws, fees, rents or wages from one country to another', () => {
    const local = /^(rent|wage|min_wage|tax_rate|property_tax|registration|licence|permits|annual_fee|service_charge)/;
    expect(REFERENCE.transferable.filter((entry) => local.test(entry.slot))).toEqual([]);
  });

  it('attaches hints to real lines and places', () => {
    for (const hint of REFERENCE.hints) {
      expect(placeIds.has(hint.place)).toBe(true);
      expect(usedSlots.has(hint.slot) || SYSTEM_SLOTS.has(hint.slot) || hint.slot === 'annual_fee').toBe(true);
    }
  });

  it('has an exchange rate and legal forms for every country', () => {
    for (const code of COUNTRY_CODES) {
      expect(REFERENCE.fx.rates[REFERENCE.countries[code]?.currency ?? '']).toBeGreaterThan(0);
      expect(REFERENCE.jurisdiction(code).forms.length).toBeGreaterThan(0);
    }
    expect(PROFILED_COUNTRIES).toEqual(['IL', 'GB', 'DE', 'US']);
  });

  it('writes every currency with the decimals people use', () => {
    for (const currency of Object.keys(REFERENCE.fx.rates)) {
      const { maximumFractionDigits } = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions();
      expect([currency, minorDigits(currency)]).toEqual([currency, maximumFractionDigits]);
    }
  });

  it('gives every line of a business its own id', () => {
    for (const { items } of BUSINESSES) expect(new Set(items.map((entry) => entry.id)).size).toBe(items.length);
  });

  it('adds calendar months without overflowing the month', () => {
    expect(addMonths('2026-08-31', 6)).toBe('2027-02-28');
    expect(addMonths('2026-12-23', 12)).toBe('2027-12-23');
    expect(addMonths('2027-08-31', 6)).toBe('2028-02-29');
  });
});

/* ---------- The whole calculation on real data ---------- */

const { search } = createPlaceSearch(COUNTRY_CODES);
function run(query: string, business: string, change: Partial<Scenario> = {}, asOf = TODAY, currency: string | null = null, country?: string): ScenarioResult {
  const hit = search(query).find(({ id }) => country === undefined || id === `c-${country.toLowerCase()}`);
  const template = BUSINESSES.find((entry) => entry.id === business);
  if (!hit || !template) throw new Error(`No fixture for ${query}`);
  const location = selectPlace(hit);
  return computeScenario({
    scenario: {
      id: 's1',
      location,
      legal_form: 'registered',
      drivers: { ...template.defaults, monthly_revenue: null },
      plan: { deposit_months: 3, reserve_months: 3, contingency_pct: 10 },
      vat_pct: null,
      overrides: {},
      custom_items: [],
      ...change,
    },
    business: template,
    reference: REFERENCE,
    chain: chainFor(location),
    nearby: nearbyFor(location),
    asOf,
    currency,
    fxOverrides: [],
  });
}
const line = (result: ScenarioResult, id: string) => result.lines.find((entry) => entry.id === id);

describe('real places', () => {
  it('computes a café in Tel Aviv', () => {
    const result = run('תל אביב', 'cafe');
    expect(result).toMatchObject({ currency: 'ILS', tax: { rate: 0.18, origin: 'reference' } });
    // 70 m² x 2,000-4,000; the published range has no middle, so its geometric mean stands in.
    expect(line(result, 'fit_out')?.cost).toEqual({ min: 14_000_000, typical: 19_600_000, max: 28_000_000 });
    // Four full-time baristas at 7,668.
    expect(line(result, 'wages')?.cost?.typical).toBe(3_067_200);
    // 7,668 x 17.01% each: below the 7,703 threshold, so only the reduced rate applies.
    expect(line(result, 'contributions')?.cost?.typical).toBe(521_731);
    expect(line(result, 'property_tax')?.item).toMatchObject({ location_scope: 'city', data_place: 'תל אביב-יפו' });
  });

  it('switches to the rules of the opening year', () => {
    const tax = (date: string) => line(run('ירושלים', 'office', {}, date), 'property_tax')?.item;
    expect(tax('2026-12-31')).toMatchObject({ typical_value: 1625.79, validity: 'expiring' }); // 50 x 390.19 / 12
    expect(tax('2027-01-01')).toMatchObject({ typical_value: 1675.38, confidence: 'benchmark' }); // 402.09 after 3.05%
    expect(tax('2028-06-01')).toMatchObject({ validity: 'expired', confidence: 'estimate' });
  });

  it('lifts pay to the minimum wage in force', () => {
    const wages = (date: string) => line(run('Berlin', 'cafe', {}, date), 'wages')?.unit_price;
    expect(wages('2026-12-30')).toMatchObject({ min: 2510, typical: 2510 });
    expect(wages('2027-01-01')).toMatchObject({ typical: 2530.67 }); // 14.60 x 40 x 52 / 12
  });

  it('falls back from Shoreditch to London to the United Kingdom', () => {
    const result = run('Shoreditch', 'shop', { legal_form: 'company' });
    expect(line(result, 'rent')?.item).toMatchObject({ location_scope: 'neighborhood', confidence: 'benchmark' });
    expect(line(result, 'wages')?.item).toMatchObject({ location_scope: 'city', data_place: 'לונדון' });
    expect(line(result, 'registration')?.item).toMatchObject({ location_scope: 'country', typical_value: 100, confidence: 'verified' });
    expect(line(result, 'pos')?.item).toMatchObject({ location_scope: 'global', confidence: 'estimate' });
  });

  it('charges New York sales tax on equipment but not on the build-out', () => {
    const result = run('Williamsburg', 'cafe', { legal_form: 'company' });
    expect(line(result, 'equipment')?.cost?.typical).toBe(4_355_000); // 40,000 x 1.08875
    expect(line(result, 'fit_out')?.tax?.typical).toBe(0);
    expect(line(result, 'annual_permit')?.item.confidence).toBe('verified');
  });

  it('leaves rent and wages empty where nothing local is known', () => {
    const result = run('Lagos', 'shop');
    for (const id of ['rent', 'wages', 'registration']) expect(line(result, id)?.item.confidence).toBe('unknown');
    expect(line(result, 'fit_out')?.item).toMatchObject({ location_scope: 'global', confidence: 'estimate' });
    expect(result.reliability.all.index).toBe(0);
  });
});

describe('invariants for any input', () => {
  it('computes the largest business that the inputs allow, in the currency of every country', () => {
    const drivers = { area_m2: LIMITS.area_m2.max, staff_fte: LIMITS.staff_fte.max, monthly_revenue: null };
    const plan = { deposit_months: LIMITS.deposit_months.max, reserve_months: LIMITS.reserve_months.max, contingency_pct: LIMITS.contingency_pct.max };
    for (const code of COUNTRY_CODES.filter((entry) => !['BV', 'TK', 'UM'].includes(entry))) {
      for (const { id } of BUSINESSES) {
        const { currency, funding } = run(countryName(code), id, { drivers, plan, vat_pct: LIMITS.vat_pct.max }, TODAY, null, code);
        expect(currency).toBe(REFERENCE.countries[code]?.currency);
        if (id !== 'other') expect(funding.max, `${id} in ${code}`).toBeGreaterThan(0);
      }
    }
  });

  /** Decimals with four digits, as the number fields produce. */
  const decimal = (min: number, max: number) => fc.integer({ min: min * 10_000, max: max * 10_000 }).map((value) => value / 10_000);
  const change = fc.record({
    legal_form: fc.constantFrom(...LEGAL_FORMS),
    drivers: fc.record({
      area_m2: decimal(LIMITS.area_m2.min, LIMITS.area_m2.max),
      staff_fte: decimal(0, LIMITS.staff_fte.max),
      monthly_revenue: fc.option(decimal(0, 1e8), { nil: null }),
    }),
    vat_pct: fc.option(decimal(0, 40), { nil: null }),
    plan: fc.record({
      deposit_months: decimal(0, 24),
      reserve_months: decimal(0, 36),
      contingency_pct: decimal(0, 100),
    }),
    overrides: fc.dictionary(
      fc.constantFrom('rent', 'wages', 'fit_out', 'goods', 'insurance'),
      fc.record({
        per: fc.constantFrom('total', 'area', 'staff', 'revenue'),
        amount: decimal(0, 1e5),
        note: fc.constantFrom('', 'quote'),
        edited_on: fc.constant(TODAY),
      }),
      { noNullPrototype: true },
    ),
  });

  it('keeps ranges ordered, records valid and totals equal to their lines', async () => {
    await fc.assert(
      fc.property(
        fc.constantFrom('תל אביב', 'Berlin', 'Shoreditch', 'Brooklyn', 'Paris', 'Lagos', 'Tokyo', 'Kuwait', 'צרפת', 'Tehran'),
        fc.constantFrom('cafe', 'shop', 'office', 'other'),
        fc.constantFrom('2026-12-23', '2027-05-01', '2031-01-01'),
        fc.constantFrom(null, 'EUR', 'JPY', 'KWD'),
        change,
        (query, business, date, currency, overrides) => {
          const result = run(query, business, overrides, date, currency);
          for (const category of ['capex', 'opex'] as const) {
            for (const level of ['min', 'typical', 'max'] as const) {
              const lines = result.lines.filter((entry) => entry.item.category === category);
              expect(lines.reduce((sum, entry) => sum + (entry.cost?.[level] ?? 0), 0)).toBe(result[category][level]);
            }
          }
          const { capex, reserve, funding } = result;
          expect(funding.typical).toBe(capex.typical + reserve.total.typical);
          expect(funding.min).toBeLessThanOrEqual(funding.typical);
          expect(funding.typical).toBeLessThanOrEqual(funding.max);
          for (const entry of result.lines) {
            expect(CostItem.safeParse(entry.item).error).toBeUndefined();
            expect((entry.cost === null) === (entry.missing !== null)).toBe(true);
          }
          for (const { index, backed_pct: backed } of Object.values(result.reliability)) {
            expect(index).toBeGreaterThanOrEqual(0);
            expect(index).toBeLessThanOrEqual(backed);
            expect(backed).toBeLessThanOrEqual(100);
          }
        },
      ),
      { numRuns: 150 },
    );
  });
});
