import { describe, expect, it } from 'vitest';
import { COUNTRY_CODES } from '../../src/data/index.ts';
import type { Override } from '../../src/engine/schema.ts';
import { createPlaceSearch } from '../../src/geo/search.ts';
import { assignPlace, selectPlace, selectPoint, withRadius } from '../../src/geo/selection.ts';
import { MAX_IMPORT_BYTES, readFile, toCsv, toJson, type NamedResult } from '../../src/state/files.ts';
import { parseNumber } from '../../src/state/numbers.ts';
import { computeOutcome } from '../../src/state/results.ts';
import { Plan, activeScenario, customItemId, emptyPlan, reduce, startHistory, type Action, type History, type NewItem } from '../../src/state/state.ts';

const TODAY = '2026-12-23';
const { search } = createPlaceSearch(COUNTRY_CODES);
function place(query: string) {
  const [hit] = search(query);
  if (!hit) throw new Error(`No such place: ${query}`);
  return selectPlace(hit);
}
const manual = (amount: number, note = ''): Override => ({ per: 'total', amount, note, edited_on: TODAY });
const run = (...actions: Action[]): History => actions.reduce(reduce, startHistory(emptyPlan(place('תל אביב'))));

function results(plan: Plan): NamedResult[] {
  return plan.scenarios.flatMap((scenario, index) => {
    const outcome = computeOutcome(plan, scenario, TODAY, null);
    return outcome.status === 'ready' ? [{ name: `תרחיש ${String(index + 1)}`, result: outcome.result }] : [];
  });
}

describe('numbers as people type them', () => {
  const bounds = { min: 0, max: 1e6, decimals: 2 };
  it.each([
    ['12500', 12_500],
    ['12,500', 12_500],
    ['₪ 12,500.50', 12_500.5],
    [' 1\u00a0000 ', 1000],
    ['\u200f7.5\u200e', 7.5],
    ['.5', 0.5],
    ['5.', 5],
    ['0', 0],
    ['3.50', 3.5],
    ['0.500', 0.5],
    ['1234.500', 1234.5],
    ['1000000', 1e6],
  ])('reads %j', (input, value) => {
    expect(parseNumber(input, bounds)).toEqual({ ok: true, value });
  });

  it.each([
    ['', 'empty'],
    ['   ', 'empty'],
    ['-5', 'negative'],
    ['\u22125', 'negative'],
    ['12,5', 'decimal_comma'],
    ['1.234,56', 'decimal_comma'],
    ['1,23,456', 'not_a_number'],
    ['1e5', 'not_a_number'],
    ['0x10', 'not_a_number'],
    ['Infinity', 'not_a_number'],
    ['NaN', 'not_a_number'],
    ['1.2.3', 'not_a_number'],
    ['=1+1', 'not_a_number'],
    ['<b>5</b>', 'not_a_number'],
    ['1000001', 'too_large'],
    ['9'.repeat(400), 'too_large'],
    ['1.2345', 'too_precise'],
    ['12.500', 'ambiguous'],
    ['€ 1.250.000', 'ambiguous'],
  ])('refuses %j', (input, problem) => {
    expect(parseNumber(input, bounds)).toEqual({ ok: false, problem });
  });

  it('accepts three decimals where the currency has them', () => {
    expect(parseNumber('12.500', { ...bounds, decimals: 3 })).toEqual({ ok: true, value: 12.5 });
  });

  it('enforces the lower bound', () => {
    expect(parseNumber('0', { ...bounds, min: 1 })).toEqual({ ok: false, problem: 'too_small' });
  });
});

describe('the plan', () => {
  it('starts valid, with and without a location', () => {
    expect(Plan.safeParse(emptyPlan()).success).toBe(true);
    expect(Plan.safeParse(emptyPlan(place('Berlin'), 'office')).success).toBe(true);
  });

  it('keeps manual amounts when the currency stays, and says so', () => {
    const edited = run({ type: 'set_override', item: 'rent', override: manual(9000) }, { type: 'choose_location', location: place('חיפה') });
    expect(activeScenario(edited.plan).overrides['rent']?.amount).toBe(9000);
    expect(edited.notice).toEqual({ kind: 'overrides_kept', count: 1 });
  });

  it('keeps a price per square metre a price per square metre', () => {
    const moved = run(
      { type: 'set_override', item: 'rent', override: { ...manual(150), per: 'area' } },
      { type: 'choose_location', location: place('חיפה') },
    );
    const rent = results(moved.plan)[0]?.result.lines.find((line) => line.id === 'rent');
    expect(rent?.cost?.typical).toBe(70 * 150 * 100);
  });

  it('drops them when the currency changes, and can bring them back', () => {
    const moved = run(
      { type: 'set_override', item: 'rent', override: manual(9000) },
      { type: 'set_vat', percent: 17 },
      { type: 'choose_location', location: place('Berlin') },
    );
    expect(activeScenario(moved.plan)).toMatchObject({ overrides: {}, vat_pct: null });
    expect(moved.notice).toEqual({ kind: 'currency_changed', from: 'ILS', to: 'EUR', dropped: 1, revenue: null });
    const back = reduce(moved, { type: 'undo' });
    expect(activeScenario(back.plan)).toMatchObject({ vat_pct: 17, location: { country: 'IL' } });
    expect(activeScenario(back.plan).overrides['rent']?.amount).toBe(9000);
  });

  it('converts the expected revenue when the currency changes', () => {
    const moved = run(
      { type: 'set_rate', from: 'EUR', to: 'ILS', rate: 4 },
      { type: 'set_drivers', drivers: { monthly_revenue: 120_000 } },
      { type: 'choose_location', location: place('Berlin') },
    );
    expect(activeScenario(moved.plan).drivers.monthly_revenue).toBe(30_000);
    expect(moved.notice).toEqual({ kind: 'currency_changed', from: 'ILS', to: 'EUR', dropped: 0, revenue: 30_000 });
    const paris = reduce(moved, { type: 'choose_location', location: place('Paris') });
    expect(activeScenario(paris.plan).drivers.monthly_revenue).toBe(30_000);
    expect(paris.notice).toBeNull();
  });

  it('does not carry a tax rate into another country with the same currency', () => {
    const moved = reduce(
      reduce(startHistory(emptyPlan(place('Berlin'))), { type: 'set_vat', percent: 19 }),
      { type: 'choose_location', location: place('Paris') },
    );
    expect(activeScenario(moved.plan).vat_pct).toBeNull();
  });

  it('gives a new business its own defaults and keeps only the lines the user added', () => {
    const item = { id: 'custom-a', name: 'אדריכל', category: 'capex', tax_class: 'services' } as const;
    const changed = run(
      { type: 'add_item', item },
      { type: 'set_override', item: 'custom-a', override: manual(5000) },
      { type: 'set_override', item: 'equipment', override: manual(100) },
      { type: 'choose_business', id: 'office' },
    );
    expect(activeScenario(changed.plan)).toMatchObject({ drivers: { area_m2: 50, staff_fte: 3 }, custom_items: [item] });
    expect(Object.keys(activeScenario(changed.plan).overrides)).toEqual(['custom-a']);
    expect(changed.notice).toEqual({ kind: 'business_changed', count: 1 });
  });

  it('removes a line together with its amount', () => {
    const item = { id: 'custom-a', name: 'רכב', category: 'capex', tax_class: 'goods' } as const;
    const removed = run(
      { type: 'add_item', item },
      { type: 'set_override', item: 'custom-a', override: manual(1) },
      { type: 'remove_item', id: 'custom-a' },
    );
    expect(activeScenario(removed.plan)).toMatchObject({ custom_items: [], overrides: {} });
  });

  it('uses one id for one line in all scenarios, and never for two different lines', () => {
    const cleaning: NewItem = { name: 'ניקיון', category: 'opex', tax_class: 'goods' };
    const parking: NewItem = { ...cleaning, name: 'חניה' };
    const add = (history: History, item: NewItem): History => reduce(history, { type: 'add_item', item: { id: customItemId(history.plan, item), ...item } });
    const select = (history: History, id: string): History => reduce(history, { type: 'select_scenario', id });
    const lines = (history: History): string[][] => history.plan.scenarios.map((scenario) => scenario.custom_items.map(({ id, name }) => `${id} ${name}`));

    const different = add(select(add(run({ type: 'add_scenario' }), parking), 's1'), cleaning);
    expect(lines(different)).toEqual([['custom-2 ניקיון'], ['custom-1 חניה']]);
    const same = add(select(different, 's2'), cleaning);
    expect(lines(same)[1]).toEqual(['custom-1 חניה', 'custom-2 ניקיון']);
    const twice = add(same, cleaning);
    expect(lines(twice)[1]).toEqual(['custom-1 חניה', 'custom-2 ניקיון', 'custom-3 ניקיון']);
    expect(Plan.safeParse(twice.plan).success).toBe(true);

    const [one, two] = different.plan.scenarios;
    const clash = { ...different.plan, scenarios: [one, { ...two, custom_items: [{ id: 'custom-2', ...parking }] }] };
    expect(Plan.safeParse(clash).success).toBe(false);
  });

  it('compares up to three scenarios and never removes the last one', () => {
    const add: Action = { type: 'add_scenario' };
    const three = run(add, add, add);
    expect(three.plan.scenarios.map((scenario) => scenario.id)).toEqual(['s1', 's2', 's3']);
    expect(three.plan.active_id).toBe('s3');
    const two = reduce(three, { type: 'remove_scenario', id: 's3' });
    expect(two.plan.active_id).toBe('s1');
    expect(reduce(two, add).plan.active_id).toBe('s3');
    const one = reduce(reduce(two, { type: 'remove_scenario', id: 's1' }), { type: 'remove_scenario', id: 's2' });
    expect(one.plan.scenarios.map((scenario) => scenario.id)).toEqual(['s2']);
  });

  it('undoes a whole edit of one field at once', () => {
    const typed = run(
      { type: 'set_drivers', drivers: { area_m2: 1 } },
      { type: 'set_drivers', drivers: { area_m2: 12 } },
      { type: 'set_drivers', drivers: { area_m2: 120 } },
    );
    expect(typed.past).toHaveLength(1);
    expect(activeScenario(reduce(typed, { type: 'undo' }).plan).drivers.area_m2).toBe(70);
  });

  it('keeps one exchange rate per pair', () => {
    const rated = run(
      { type: 'set_rate', from: 'ILS', to: 'USD', rate: 0.3 },
      { type: 'set_rate', from: 'USD', to: 'ILS', rate: 3.5 },
    );
    expect(rated.plan.fx_overrides).toEqual([{ from: 'USD', to: 'ILS', rate: 3.5 }]);
    expect(reduce(rated, { type: 'set_rate', from: 'ILS', to: 'USD', rate: null }).plan.fx_overrides).toEqual([]);
  });
});

describe('selections', () => {
  it('lets the user settle which city a point belongs to', () => {
    const point = selectPoint({ lat: 32.084, lon: 34.801 });
    if (!point) throw new Error('Expected a place');
    const moved = assignPlace(point.selection, 'il-tlv');
    expect(moved).toMatchObject({ place_id: 'il-tlv', label: 'תל אביב-יפו, ישראל', precision: 'exact_address', lat: 32.084 });
    expect(withRadius(moved, 10).radius_m).toBe(50);
  });
});

describe('CSV', () => {
  const plan = run(
    { type: 'set_override', item: 'rent', override: manual(9000, '=HYPERLINK("https://evil.example","x")') },
    { type: 'set_override', item: 'wages', override: manual(100, 'say "hi", then leave') },
    { type: 'set_override', item: 'fit_out', override: manual(100, "deposit; =cmd|' /C calc'!A0; -5%") },
    { type: 'add_item', item: { id: 'custom-a', name: '@SUM(A1:A9)', category: 'opex', tax_class: 'services' } },
    { type: 'add_item', item: { id: 'custom-b', name: '＝1+1', category: 'opex', tax_class: 'services' } },
  ).plan;
  const csv = toCsv(results(plan));

  it('opens as Hebrew text with a fixed set of columns', () => {
    expect(csv.startsWith('\ufeffתרחיש,מיקום,')).toBe(true);
    expect(csv.endsWith('\r\n')).toBe(true);
    expect(csv).toContain('אינה ייעוץ');
  });

  it('defuses text that a spreadsheet would run as a formula', () => {
    expect(csv).toContain(`"'=HYPERLINK(""https://evil.example"",""x"")"`);
    expect(csv).toContain(`,'@SUM(A1:A9),`);
    expect(csv).toContain(`,'＝1+1,`);
    // A spreadsheet that splits at semicolons finds no formula either.
    expect(csv).toContain(`"deposit;' =cmd|' /C calc'!A0;' -5%"`);
    const cells = csv.split('\r\n').flatMap((row) => row.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/));
    expect(cells.filter((cell) => /^"?[=+@\t]/.test(cell) || /^"?-(?!\d)/.test(cell))).toEqual([]);
  });

  it('quotes commas and quotes', () => {
    expect(csv).toContain('"say ""hi"", then leave"');
  });

  it('writes totals that match the lines', () => {
    const [first] = results(plan);
    const { result } = first!;
    const rows = csv.split('\r\n');
    const total = rows.find((row) => row.includes('סך עלות פתיחה (CAPEX)'));
    expect(total).toContain(`,${String(result.capex.min / 100)},${String(result.capex.typical / 100)},${String(result.capex.max / 100)},ILS`);
  });
});

describe('JSON files', () => {
  const { plan } = run({ type: 'set_override', item: 'rent', override: manual(9000, 'חוזה') }, { type: 'add_scenario' });
  const text = toJson(plan, results(plan), new Date('2026-12-23T10:00:00Z'));

  it('survives a round trip', () => {
    expect(readFile(text)).toEqual({ ok: true, plan });
  });

  it('exports full cost records', () => {
    const data = JSON.parse(text) as { results: { items: Record<string, unknown>[] }[] };
    const rent = data.results[0]?.items.find((item) => item['id'] === 'rent');
    expect(rent).toMatchObject({ category: 'opex', typical_value: 9000, confidence: 'verified', source_url_or_ref: 'הזנה ידנית: חוזה' });
  });

  it('refuses what it did not write', () => {
    const file = JSON.parse(text) as { plan: { scenarios: { location: Record<string, unknown> }[] } };
    const withLocation = (change: Record<string, unknown>) =>
      JSON.stringify({ ...file, plan: { ...file.plan, scenarios: file.plan.scenarios.map((scenario) => ({ ...scenario, location: { ...scenario.location, ...change } })) } });
    expect(readFile('not json')).toEqual({ ok: false, problem: 'not_json' });
    expect(readFile('null')).toEqual({ ok: false, problem: 'not_ours' });
    expect(readFile('{"kind":"other"}')).toEqual({ ok: false, problem: 'not_ours' });
    expect(readFile(' '.repeat(MAX_IMPORT_BYTES + 1))).toEqual({ ok: false, problem: 'too_large' });
    expect(readFile(withLocation({ lat: 400 }))).toEqual({ ok: false, problem: 'not_ours' });
    expect(readFile(withLocation({ country: 'ZZ', place_id: null }))).toEqual({ ok: false, problem: 'not_ours' });
    expect(readFile(withLocation({ country: 'US' }))).toEqual({ ok: false, problem: 'not_ours' });
    expect(readFile(withLocation({ extra: 1 }))).toEqual({ ok: false, problem: 'not_ours' });
  });

  it('cannot plant results, unknown lines or prototype keys', () => {
    const hostile = text
      .replace('"overrides": {', `"overrides": {"__proto__": ${JSON.stringify(manual(1))}, "ghost": ${JSON.stringify(manual(1))},`)
      .replace(/"typical_value": [\d.]+/, '"typical_value": 1');
    const read = readFile(hostile);
    expect(read).toEqual({ ok: true, plan });
    expect(({} as Record<string, unknown>)['amount']).toBeUndefined();
  });
});
