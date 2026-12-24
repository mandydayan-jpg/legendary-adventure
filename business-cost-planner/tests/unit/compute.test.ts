import { describe, expect, it } from 'vitest';
import { computeScenario, type Amounts, type ScenarioResult } from '../../src/engine/compute.ts';
import { contributionsPerEmployee, teamContributions } from '../../src/engine/payroll.ts';
import { rentBasedTax } from '../../src/engine/property-tax.ts';
import { ratio, toNumber } from '../../src/engine/ratio.ts';
import type { ContributionScheme, ItemDefinition, RentBasedTax } from '../../src/engine/reference.ts';
import { assessReliability } from '../../src/engine/reliability.ts';
import { CostItem } from '../../src/engine/schema.ts';
import { CITY, COUNTRY, datum, input, item, manual, reference, scenario } from './fixtures.ts';

const major = ({ min, typical, max }: Amounts): number[] => [min / 100, typical / 100, max / 100];
const line = (result: ScenarioResult, id: string) => {
  const found = result.lines.find((entry) => entry.id === id);
  if (!found) throw new Error(`No line ${id}`);
  return found;
};

const scheme = (overrides: Partial<ContributionScheme> = {}): ContributionScheme => ({
  place: COUNTRY.id,
  currency: 'AAA',
  rules: [{ name: 'flat', rate: 0.1, from: 0, to: null }],
  allowance: 0,
  confidence: 'verified',
  sources: ['s1'],
  as_of: '2026-01-01',
  valid_from: '2026-01-01',
  valid_until: '2026-12-31',
  expiry: 'law',
  note: '',
  ...overrides,
});

describe('payroll', () => {
  it('applies each rate to its own band, per employee', () => {
    // Israel 2026: 4.51% up to 7,703 a month, 7.6% above, and 12.5% for pension and severance.
    const rules = [
      { name: 'reduced', rate: 0.0451, from: 0, to: 92_436 },
      { name: 'full', rate: 0.076, from: 92_436, to: 622_920 },
      { name: 'pension', rate: 0.125, from: 0, to: null },
    ];
    const at = (pay: number): number => toNumber(contributionsPerEmployee(ratio(pay), rules), 4);
    expect(at(6443.85)).toBe(1096.0989);
    expect(at(10_000)).toBe(1771.9773);
    // Above the ceiling only the pension keeps growing.
    expect(at(60_000) - at(51_910)).toBeCloseTo(8090 * 0.125, 6);
    expect(at(0)).toBe(0);
  });

  it('takes the allowance off the minimum and the typical value, but not off the maximum', () => {
    const wages = { min: ratio(2000), typical: ratio(4000), max: ratio(4000) };
    const total = teamContributions(wages, ratio(2), scheme({ allowance: 3600 }));
    expect([total.min, total.typical, total.max].map((value) => toNumber(value))).toEqual([0, 100, 400]);
  });

  it('is zero without employees', () => {
    const wages = { min: ratio(0), typical: ratio(0), max: ratio(0) };
    expect(teamContributions(wages, ratio(0), scheme()).max).toEqual(ratio(0));
  });
});

describe('rent-based property tax', () => {
  const tax: RentBasedTax = {
    place: COUNTRY.id,
    currency: 'AAA',
    bands: [
      { up_to: 51_000, rate: 0.432, retail_rate: 0.382 },
      { up_to: null, rate: 0.48, retail_rate: 0.43 },
    ],
    relief: { full_up_to: 12_000, none_from: 15_000 },
    sources: ['s1'],
    as_of: '2026-01-01',
    valid_from: '2026-04-01',
    valid_until: '2027-03-31',
    note: '',
  };
  const yearly = (rent: number, retail = false): number => toNumber(rentBasedTax(ratio(rent), tax, retail), 4);

  it('follows the relief, the bands and the use of the premises', () => {
    expect(yearly(12_000)).toBe(0);
    expect(yearly(13_500)).toBe(2916); // half of 13,500 x 43.2%
    expect(yearly(15_000)).toBe(6480);
    expect(yearly(50_999.99)).toBe(22_031.9957);
    expect(yearly(51_000)).toBe(24_480);
    expect(yearly(51_000, true)).toBe(21_930);
  });
});

describe('reliability index', () => {
  it('is the backed share of the first-year budget, times coverage', () => {
    const result = assessReliability([
      { category: 'capex', amount: 1200, backing: 'manual' },
      { category: 'opex', amount: 100, backing: 'verified' }, // 1,200 a year
      { category: 'capex', amount: 2400, backing: 'estimate' },
      { category: 'opex', amount: null, backing: null },
    ]);
    expect(result.backed_pct).toBe(50);
    expect(result.index).toBe(38); // 50% x 3 of 4 lines, rounded half up
    expect(result.amounts).toEqual({ manual: 1200, verified: 1200, benchmark: 0, estimate: 2400 });
  });

  it('does not call a nearly empty plan reliable', () => {
    const gaps = Array.from({ length: 9 }, () => ({ category: 'capex', amount: null, backing: null }) as const);
    expect(assessReliability([{ category: 'capex', amount: 100, backing: 'verified' }, ...gaps]).index).toBe(10);
  });

  it('stays defined without a budget', () => {
    expect(assessReliability([])).toMatchObject({ index: 0, backed_pct: 0 });
    expect(assessReliability([{ category: 'capex', amount: 0, backing: 'verified' }]).index).toBe(100);
    expect(assessReliability([{ category: 'capex', amount: 0, backing: 'estimate' }]).index).toBe(0);
  });
});

/* ---------- The whole calculation, on round numbers ---------- */

const fitOut = item({ id: 'fit_out', tax_class: 'construction', rule: { kind: 'lookup', slot: 'fit_out' } });
const fee = item({ id: 'fee', tax_class: 'public_fee', rule: { kind: 'lookup', slot: 'fee', by_form: true } });
const rent = item({ id: 'rent', category: 'opex', tax_class: 'rent', role: 'rent', rule: { kind: 'lookup', slot: 'rent' } });
const wages = item({ id: 'wages', category: 'opex', tax_class: 'wages', role: 'wages', rule: { kind: 'wages', slot: 'wage' } });
const contributions = item({ id: 'contributions', category: 'opex', tax_class: 'wages', rule: { kind: 'contributions' } });
const goods = item({ id: 'goods', category: 'opex', tax_class: 'resale_goods', rule: { kind: 'lookup', slot: 'goods' } });
const ITEMS: readonly ItemDefinition[] = [fitOut, fee, rent, wages, contributions, goods];

const DATA = reference({
  data: [
    datum({ slot: 'tax_rate', unit: 'rate', typical: 0.2, confidence: 'verified' }),
    datum({ slot: 'fit_out', unit: 'm2', min: 80, typical: 100, max: 130, confidence: 'estimate' }),
    datum({ slot: 'fee.registered', typical: 300, confidence: 'verified' }),
    datum({ slot: 'fee.unregistered', typical: 50, confidence: 'verified' }),
    datum({ slot: 'rent', place: CITY.id, unit: 'm2_month', min: 8, typical: 10, max: 15 }),
    datum({ slot: 'wage', unit: 'fte_hour', min: 10, typical: 12, max: 14 }),
    datum({ slot: 'min_wage', unit: 'fte_hour', typical: 11, confidence: 'verified' }),
    datum({ slot: 'goods', unit: 'revenue_share', typical: 0.3, confidence: 'estimate' }),
  ],
  contributions: [scheme()],
});
const plan = { deposit_months: 3, reserve_months: 2, contingency_pct: 10 };
const base = input(ITEMS, { reference: DATA, scenario: scenario({ plan }) });

describe('a whole scenario', () => {
  const result = computeScenario(base);

  it('computes every line from its driver', () => {
    expect(major(line(result, 'fit_out').cost!)).toEqual([8000, 10_000, 13_000]);
    expect(major(line(result, 'rent').cost!)).toEqual([800, 1000, 1500]);
    // Two employees at 160 hours; the lower bound rises from 10 to the legal minimum of 11.
    expect(major(line(result, 'wages').cost!)).toEqual([3520, 3840, 4480]);
    expect(major(line(result, 'contributions').cost!)).toEqual([352, 384, 448]);
    expect(line(result, 'fee').cost).toEqual({ min: 30_000, typical: 30_000, max: 30_000 });
  });

  it('keeps capex, opex and the reserve apart, and adds them up', () => {
    expect(major(result.capex)).toEqual([8300, 10_300, 13_300]);
    expect(major(result.opex)).toEqual([4672, 5224, 6428]);
    expect(major(result.reserve.deposit!)).toEqual([2400, 3000, 4500]);
    expect(major(result.reserve.contingency)).toEqual([830, 1030, 1330]);
    expect(major(result.reserve.operating)).toEqual([9344, 10_448, 12_856]);
    // Deductible VAT on the fit-out: paid at once, refunded later.
    expect(major(result.reserve.tax_float)).toEqual([1600, 2000, 2600]);
    expect(major(result.funding)).toEqual([22_474, 26_778, 34_586]);
  });

  it('asks for revenue instead of assuming it', () => {
    expect(line(result, 'goods')).toMatchObject({ cost: null, missing: 'needs_revenue' });
    expect(line(result, 'goods').item).toMatchObject({ confidence: 'unknown', layer: 'none', typical_value: null });
    expect(result.missing_lines).toBe(1);
    const drivers = { ...base.scenario.drivers, monthly_revenue: 10_000 };
    const withRevenue = computeScenario({ ...base, scenario: { ...base.scenario, drivers } });
    expect(major(line(withRevenue, 'goods').cost!)).toEqual([3000, 3000, 3000]);
  });

  it('writes items that satisfy the public schema', () => {
    for (const { item: record } of result.lines) expect(CostItem.safeParse(record).error).toBeUndefined();
    expect(line(result, 'rent').item).toMatchObject({
      location_scope: 'city',
      data_place: 'City',
      confidence: 'benchmark',
      source_url_or_ref: 'https://one.example/',
      tax_treatment: { status: 'exempt', rate: null },
    });
  });
});

describe('legal form and sales tax', () => {
  const unregistered = computeScenario({ ...base, scenario: scenario({ plan, legal_form: 'unregistered' }) });

  it('makes the tax a cost when the business cannot deduct it', () => {
    expect(major(line(unregistered, 'fit_out').net!)).toEqual([8000, 10_000, 13_000]);
    expect(major(line(unregistered, 'fit_out').cost!)).toEqual([9600, 12_000, 15_600]);
    expect(major(unregistered.reserve.tax_float)).toEqual([0, 0, 0]);
  });

  it('never taxes exempt and out-of-scope lines', () => {
    for (const id of ['rent', 'wages', 'fee']) expect(line(unregistered, id).tax).toEqual({ min: 0, typical: 0, max: 0 });
  });

  it('uses the fee of the chosen form', () => {
    expect(line(unregistered, 'fee').cost?.typical).toBe(5000);
  });

  it('lets the user correct the rate', () => {
    const typed = computeScenario({ ...base, scenario: scenario({ plan, legal_form: 'unregistered', vat_pct: 17.5 }) });
    expect(typed.tax).toMatchObject({ rate: 0.175, origin: 'manual' });
    expect(line(typed, 'fit_out').cost?.typical).toBe(1_175_000);
  });

  it('marks the tax as unknown when no rate was found, and warns', () => {
    const data = { ...DATA, data: DATA.data.filter((entry) => entry.slot !== 'tax_rate') };
    const result = computeScenario({ ...base, reference: data });
    expect(line(result, 'fit_out').item.tax_treatment).toMatchObject({ status: 'unknown', rate: null });
    expect(result.warnings).toContainEqual({ kind: 'tax_unknown' });
  });

  it('warns when the turnover exceeds the ceiling of the form', () => {
    const at = (monthly: number) =>
      computeScenario({
        ...base,
        scenario: scenario({ legal_form: 'unregistered', drivers: { ...base.scenario.drivers, monthly_revenue: monthly } }),
      }).warnings.some((warning) => warning.kind === 'over_ceiling');
    expect([at(8333.33), at(8333.34)]).toEqual([false, true]);
  });
});

describe('manual values', () => {
  const run = (overrides: Parameters<typeof scenario>[0]) => computeScenario({ ...base, scenario: scenario({ plan, ...overrides }) });

  it('replaces the whole line and updates everything derived from it', () => {
    const result = run({ overrides: { rent: manual(2000), wages: manual(5000) } });
    expect(major(line(result, 'rent').cost!)).toEqual([2000, 2000, 2000]);
    expect(major(line(result, 'contributions').cost!)).toEqual([500, 500, 500]);
    expect(major(result.reserve.deposit!)).toEqual([6000, 6000, 6000]);
    expect(result.opex.typical).toBe(750_000);
  });

  it('follows the driver when the unit price was typed', () => {
    const result = run({
      drivers: { area_m2: 40, staff_fte: 2, monthly_revenue: 10_000 },
      overrides: { rent: manual(25, { per: 'area' }), goods: manual(35, { per: 'revenue' }) },
    });
    expect(line(result, 'rent').cost?.typical).toBe(100_000);
    expect(line(result, 'goods').cost?.typical).toBe(350_000);
  });

  it('keeps a typed unit price per unit where the reference data says nothing about the line', () => {
    const overrides = { rent: manual(25, { per: 'area' }), wages: manual(4000, { per: 'staff' }) };
    const elsewhere = computeScenario({ ...base, reference: { ...DATA, data: [] }, scenario: scenario({ overrides }) });
    expect(line(elsewhere, 'rent')).toMatchObject({ driver: 'area', quantity: 100, cost: { typical: 250_000 } });
    expect(line(elsewhere, 'wages')).toMatchObject({ driver: 'staff', quantity: 2, cost: { typical: 800_000 } });
  });

  it('keeps a typed percentage in sight while it waits for the revenue', () => {
    const waiting = line(run({ overrides: { goods: manual(35, { per: 'revenue' }) } }), 'goods');
    expect(waiting).toMatchObject({ cost: null, missing: 'needs_revenue', driver: 'revenue', unit_price: { typical: 0.35 } });
  });

  it('counts as verified only when the user names a source', () => {
    const result = run({ overrides: { rent: manual(2000), fit_out: manual(9000, { note: 'Quote no. 7' }) } });
    expect(line(result, 'rent').item).toMatchObject({ layer: 'manual', confidence: 'estimate', source_url_or_ref: 'הזנה ידנית' });
    expect(line(result, 'fit_out').item).toMatchObject({ layer: 'manual', confidence: 'verified', note: 'Quote no. 7' });
  });

  it('raises the reliability index', () => {
    const before = computeScenario(base).reliability.all.index;
    const after = run({ overrides: { rent: manual(1000), fit_out: manual(10_000), wages: manual(3840) } });
    expect(after.reliability.all.index).toBeGreaterThan(before);
    expect(after.reliability.all.backed_pct).toBe(100);
    expect(after.reliability.all.index).toBe(83); // five of six lines are known
  });

  it('adds lines of the user, and shows them as missing until they have an amount', () => {
    const custom = { id: 'custom-a1', name: 'Cleaning', category: 'opex', tax_class: 'services' } as const;
    expect(line(run({ custom_items: [custom] }), 'custom-a1')).toMatchObject({ cost: null, missing: 'needs_input' });
    const filled = run({ custom_items: [custom], overrides: { 'custom-a1': manual(250) } });
    expect(line(filled, 'custom-a1').cost?.typical).toBe(25_000);
  });

  it('accepts zero as an answer', () => {
    const result = run({ overrides: { rent: manual(0) } });
    expect(line(result, 'rent')).toMatchObject({ missing: null, cost: { typical: 0 } });
    expect(line(result, 'rent').item.confidence).toBe('estimate');
  });
});

describe('gaps', () => {
  const without = (...slots: string[]) =>
    computeScenario({ ...base, reference: { ...DATA, data: DATA.data.filter((entry) => !slots.includes(entry.slot)) } });

  it('leaves a line empty, never zero, when nothing is known', () => {
    const result = without('rent');
    expect(line(result, 'rent')).toMatchObject({ cost: null, missing: 'no_data' });
    expect(result.reserve.deposit).toBeNull();
  });

  it('does not turn the minimum wage into a wage, but quotes it', () => {
    const result = without('wage');
    expect(line(result, 'wages')).toMatchObject({ cost: null, missing: 'no_data' });
    expect(line(result, 'wages').item.note).toContain('1,760 AAA');
    expect(line(result, 'contributions')).toMatchObject({ cost: null, missing: 'needs_wages' });
  });

  it('needs no wage data when there are no employees', () => {
    const drivers = { area_m2: 100, staff_fte: 0, monthly_revenue: null };
    const result = computeScenario({ ...base, scenario: scenario({ drivers }) });
    expect(line(result, 'wages').cost?.typical).toBe(0);
    expect(line(result, 'contributions').cost?.typical).toBe(0);
  });

  it('omits a line that exists only in some places', () => {
    const permit = item({ id: 'permit', only_if_found: true, rule: { kind: 'lookup', slot: 'permit' } });
    expect(computeScenario(input([permit], { reference: DATA })).lines).toHaveLength(0);
  });
});

describe('currency of the results', () => {
  it('converts each line once, so the columns still add up', () => {
    const result = computeScenario({ ...base, currency: 'BBB' });
    expect(result).toMatchObject({ currency: 'BBB', local_currency: 'AAA' });
    expect(line(result, 'rent').cost?.typical).toBe(25_000);
    for (const [category, total] of [['capex', result.capex], ['opex', result.opex]] as const) {
      const lines = result.lines.filter((entry) => entry.item.category === category);
      expect(lines.reduce((sum, entry) => sum + (entry.cost?.typical ?? 0), 0)).toBe(total.typical);
    }
  });

  it('honours the minor unit of the target currency', () => {
    const yen = computeScenario({ ...base, currency: 'JPY' });
    expect(line(yen, 'rent').item.typical_value).toBe(37_500);
    expect(Number.isInteger(line(yen, 'fit_out').item.min_value)).toBe(true);
  });

  it('warns about an old rate only when a conversion took place', () => {
    const later = { ...base, asOf: '2026-08-01' };
    expect(computeScenario({ ...later, currency: 'BBB' }).warnings).toContainEqual({ kind: 'fx_stale', as_of: '2026-06-14' });
    expect(computeScenario(later).warnings.some((warning) => warning.kind === 'fx_stale')).toBe(false);
  });

  it('uses the rate typed by the user', () => {
    const result = computeScenario({ ...base, currency: 'BBB', fxOverrides: [{ from: 'BBB', to: 'AAA', rate: 5 }] });
    expect(line(result, 'rent').cost?.typical).toBe(20_000);
  });
});

it('gives the same answer every time, in any order of lines', () => {
  const first = computeScenario(base);
  expect(computeScenario(base)).toEqual(first);
  const reversed = computeScenario({ ...base, business: { ...base.business, items: ITEMS.toReversed() } });
  expect([reversed.capex, reversed.opex, reversed.funding]).toEqual([first.capex, first.opex, first.funding]);
});
