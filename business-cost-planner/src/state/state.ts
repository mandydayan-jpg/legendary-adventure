import * as z from 'zod';
import { BUSINESSES } from '../data/businesses.ts';
import { REFERENCE } from '../data/index.ts';
import { exchangeRate } from '../engine/fx.ts';
import { maxTyped } from '../engine/money.ts';
import { mul, ratio, toNumber } from '../engine/ratio.ts';
import type { BusinessTemplate } from '../engine/reference.ts';
import { chainFor } from '../geo/selection.ts';
import {
  CurrencyCode,
  FxOverride,
  IsoDate,
  LIMITS,
  LocationSelection,
  Scenario,
  type CustomItem,
  type LegalForm,
  type Override,
} from '../engine/schema.ts';

/** The engine and the place table must agree on where the location is, also when it comes from a file. */
const KnownLocation = LocationSelection.refine(
  (location) =>
    Object.hasOwn(REFERENCE.countries, location.country) &&
    chainFor(location).at(-1)?.id === `c-${location.country.toLowerCase()}`,
  'Unknown country, or a place outside it',
);

/** A scenario that may still wait for a location. */
export const DraftScenario = Scenario.extend({ location: KnownLocation.nullable() });
export type DraftScenario = z.infer<typeof DraftScenario>;

const FIRST_BUSINESS = BUSINESSES[0]?.id ?? '';

const sameItem = (a: NewItem, b: NewItem): boolean => a.name === b.name && a.category === b.category && a.tax_class === b.tax_class;

/** One id means one line in all scenarios. */
function consistentItems(scenarios: readonly DraftScenario[]): boolean {
  const items = scenarios.flatMap((scenario) => scenario.custom_items);
  return items.every((item) => items.every((other) => other.id !== item.id || sameItem(item, other)));
}

export const Plan = z
  .strictObject({
    business_id: z.string().refine((id) => BUSINESSES.some((business) => business.id === id), 'Unknown business'),
    /** Data must hold on this date; null means today. */
    opening_date: IsoDate.nullable(),
    /** Common currency for the comparison and the converted totals. */
    currency: CurrencyCode.refine((code) => Object.hasOwn(REFERENCE.fx.rates, code), 'No exchange rate'),
    fx_overrides: z.array(FxOverride).max(10),
    scenarios: z.array(DraftScenario).min(1).max(LIMITS.scenarios),
    active_id: z.string(),
  })
  .refine((plan) => plan.scenarios.some((scenario) => scenario.id === plan.active_id), 'No active scenario')
  .refine((plan) => new Set(plan.scenarios.map((scenario) => scenario.id)).size === plan.scenarios.length, 'Repeated scenario id')
  .refine((plan) => consistentItems(plan.scenarios), 'One id for two different lines');
export type Plan = z.infer<typeof Plan>;

export function businessOf(id: string): BusinessTemplate {
  const business = BUSINESSES.find((entry) => entry.id === id);
  if (!business) throw new RangeError(`Unknown business: ${id}`);
  return business;
}

export function emptyPlan(location: LocationSelection | null = null, businessId = FIRST_BUSINESS): Plan {
  const { defaults } = businessOf(businessId);
  return {
    business_id: businessId,
    opening_date: null,
    currency: 'ILS',
    fx_overrides: [],
    active_id: 's1',
    scenarios: [
      {
        id: 's1',
        location,
        legal_form: 'registered',
        drivers: { ...defaults, monthly_revenue: null },
        plan: { deposit_months: 3, reserve_months: 3, contingency_pct: 10 },
        vat_pct: null,
        overrides: {},
        custom_items: [],
      },
    ],
  };
}

export function activeScenario(plan: Plan): DraftScenario {
  const scenario = plan.scenarios.find((entry) => entry.id === plan.active_id) ?? plan.scenarios[0];
  if (!scenario) throw new RangeError('A plan has at least one scenario');
  return scenario;
}

export type NewItem = Omit<CustomItem, 'id'>;

/**
 * The comparison matches lines by id. A line that was already added to another
 * scenario keeps its id here, and no two different lines share one.
 */
export function customItemId(plan: Plan, item: NewItem): string {
  const own = new Set(activeScenario(plan).custom_items.map(({ id }) => id));
  const all = plan.scenarios.flatMap((scenario) => scenario.custom_items);
  const twin = all.find((other) => !own.has(other.id) && sameItem(other, item));
  if (twin) return twin.id;
  const taken = new Set(all.map(({ id }) => id));
  for (let index = 1; ; index += 1) {
    const id = `custom-${String(index)}`;
    if (!taken.has(id)) return id;
  }
}

const currencyAt = (location: LocationSelection | null): string | null =>
  location && (REFERENCE.countries[location.country]?.currency ?? null);

/* ---------- Actions ---------- */

export type Action =
  | { readonly type: 'choose_business'; readonly id: string }
  | { readonly type: 'choose_location'; readonly location: LocationSelection }
  | { readonly type: 'choose_form'; readonly form: LegalForm }
  | { readonly type: 'set_drivers'; readonly drivers: Partial<DraftScenario['drivers']> }
  | { readonly type: 'set_reserve'; readonly plan: Partial<DraftScenario['plan']> }
  | { readonly type: 'set_vat'; readonly percent: number | null }
  | { readonly type: 'set_override'; readonly item: string; readonly override: Override | null }
  | { readonly type: 'clear_overrides' }
  | { readonly type: 'add_item'; readonly item: CustomItem }
  | { readonly type: 'remove_item'; readonly id: string }
  | { readonly type: 'set_opening_date'; readonly date: string | null }
  | { readonly type: 'set_currency'; readonly currency: string }
  | { readonly type: 'set_rate'; readonly from: string; readonly to: string; readonly rate: number | null }
  | { readonly type: 'add_scenario' }
  | { readonly type: 'remove_scenario'; readonly id: string }
  | { readonly type: 'select_scenario'; readonly id: string }
  | { readonly type: 'load'; readonly plan: Plan }
  /** An empty plan for the same business, without a location. */
  | { readonly type: 'start_over' }
  | { readonly type: 'undo' };

/** Something the user should know about what an action did beyond the obvious. */
export type Notice =
  | { readonly kind: 'overrides_kept'; readonly count: number }
  | {
      readonly kind: 'currency_changed';
      readonly from: string;
      readonly to: string;
      /** Typed amounts were in the old currency, so they are gone. */
      readonly dropped: number;
      /** The expected revenue, carried over at the exchange rate; null when none was set. */
      readonly revenue: number | null;
    }
  | { readonly kind: 'overrides_cleared'; readonly count: number }
  | { readonly kind: 'business_changed'; readonly count: number }
  | { readonly kind: 'scenario_added' }
  | { readonly kind: 'scenario_removed' }
  | { readonly kind: 'cleared' }
  | { readonly kind: 'loaded' };

export interface History {
  readonly plan: Plan;
  readonly past: readonly Plan[];
  readonly notice: Notice | null;
  /** Typing in one field is one step back, not one per keystroke. */
  readonly field: string | null;
}

const MAX_HISTORY = 50;

export function startHistory(plan: Plan): History {
  return { plan, past: [], notice: null, field: null };
}

const updateActive = (plan: Plan, change: (scenario: DraftScenario) => DraftScenario): Plan => ({
  ...plan,
  scenarios: plan.scenarios.map((scenario) => (scenario.id === plan.active_id ? change(scenario) : scenario)),
});

function without<T>(record: Readonly<Record<string, T>>, id: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([key]) => key !== id));
}

/** Amounts typed for the lines of one business make no sense for another; the user's own lines stay. */
function forBusiness(scenario: DraftScenario, business: BusinessTemplate): DraftScenario {
  const own = new Set(scenario.custom_items.map((item) => item.id));
  return {
    ...scenario,
    drivers: { ...scenario.drivers, ...business.defaults },
    overrides: Object.fromEntries(Object.entries(scenario.overrides).filter(([id]) => own.has(id))),
  };
}

const countOverrides = (scenarios: readonly DraftScenario[]): number =>
  scenarios.reduce((sum, scenario) => sum + Object.keys(scenario.overrides).length, 0);

interface Step {
  readonly plan: Plan;
  readonly notice?: Notice | null;
}

/**
 * Typed amounts belong to the currency they were typed in. Local prices are
 * dropped when it changes; the expected revenue is the user's own plan, so it is
 * converted, and the notice says so.
 */
function relocate(plan: Plan, active: DraftScenario, location: LocationSelection): Step {
  const from = currencyAt(active.location);
  const to = currencyAt(location);
  const typed = countOverrides([active]);
  const sameCountry = active.location?.country === location.country;
  const moved: DraftScenario = { ...active, location, vat_pct: sameCountry ? active.vat_pct : null };
  if (from === null || to === null || from === to) {
    const elsewhere = active.location !== null && active.location.place_id !== location.place_id;
    return { plan: updateActive(plan, () => moved), notice: typed > 0 && elsewhere ? { kind: 'overrides_kept', count: typed } : null };
  }

  const { monthly_revenue: before } = active.drivers;
  const converted = before === null ? null : toNumber(mul(ratio(before), exchangeRate(REFERENCE.fx, from, to, plan.fx_overrides)), 0);
  const revenue = converted !== null && converted <= maxTyped(to) ? converted : null;
  return {
    plan: updateActive(plan, () => ({ ...moved, drivers: { ...moved.drivers, monthly_revenue: revenue }, overrides: {} })),
    notice: typed > 0 || before !== null ? { kind: 'currency_changed', from, to, dropped: typed, revenue } : null,
  };
}

function apply(plan: Plan, action: Exclude<Action, { type: 'undo' }>): Step {
  const active = activeScenario(plan);
  switch (action.type) {
    case 'choose_business': {
      const business = businessOf(action.id);
      const scenarios = plan.scenarios.map((scenario) => forBusiness(scenario, business));
      const dropped = countOverrides(plan.scenarios) - countOverrides(scenarios);
      return {
        plan: { ...plan, business_id: action.id, scenarios },
        notice: dropped > 0 ? { kind: 'business_changed', count: dropped } : null,
      };
    }
    case 'choose_location':
      return relocate(plan, active, action.location);
    case 'choose_form':
      return { plan: updateActive(plan, (scenario) => ({ ...scenario, legal_form: action.form })) };
    case 'set_drivers':
      return { plan: updateActive(plan, (scenario) => ({ ...scenario, drivers: { ...scenario.drivers, ...action.drivers } })) };
    case 'set_reserve':
      return { plan: updateActive(plan, (scenario) => ({ ...scenario, plan: { ...scenario.plan, ...action.plan } })) };
    case 'set_vat':
      return { plan: updateActive(plan, (scenario) => ({ ...scenario, vat_pct: action.percent })) };
    case 'set_override': {
      const { item, override } = action;
      return {
        plan: updateActive(plan, (scenario) => ({
          ...scenario,
          overrides: override ? { ...scenario.overrides, [item]: override } : without(scenario.overrides, item),
        })),
      };
    }
    case 'clear_overrides':
      return {
        plan: updateActive(plan, (scenario) => ({ ...scenario, overrides: {} })),
        notice: { kind: 'overrides_cleared', count: countOverrides([active]) },
      };
    case 'add_item':
      if (active.custom_items.length >= LIMITS.custom_items) return { plan };
      return {
        plan: updateActive(plan, (scenario) => ({ ...scenario, custom_items: [...scenario.custom_items, action.item] })),
      };
    case 'remove_item':
      return {
        plan: updateActive(plan, (scenario) => ({
          ...scenario,
          custom_items: scenario.custom_items.filter((item) => item.id !== action.id),
          overrides: without(scenario.overrides, action.id),
        })),
      };
    case 'set_opening_date':
      return { plan: { ...plan, opening_date: action.date } };
    case 'set_currency':
      return { plan: { ...plan, currency: action.currency } };
    case 'set_rate': {
      const { from, to, rate } = action;
      const others = plan.fx_overrides.filter(
        (entry) => !(entry.from === from && entry.to === to) && !(entry.from === to && entry.to === from),
      );
      return { plan: { ...plan, fx_overrides: rate === null ? others : [...others, { from, to, rate }] } };
    }
    case 'add_scenario': {
      if (plan.scenarios.length >= LIMITS.scenarios) return { plan };
      const taken = new Set(plan.scenarios.map((scenario) => scenario.id));
      const id = ['s1', 's2', 's3'].find((candidate) => !taken.has(candidate));
      if (id === undefined) return { plan };
      return {
        plan: { ...plan, active_id: id, scenarios: [...plan.scenarios, { ...active, id }] },
        notice: { kind: 'scenario_added' },
      };
    }
    case 'remove_scenario': {
      const scenarios = plan.scenarios.filter((scenario) => scenario.id !== action.id);
      const [first] = scenarios;
      if (!first || scenarios.length === plan.scenarios.length) return { plan };
      const active_id = plan.active_id === action.id ? first.id : plan.active_id;
      return { plan: { ...plan, scenarios, active_id }, notice: { kind: 'scenario_removed' } };
    }
    case 'select_scenario':
      return plan.scenarios.some((scenario) => scenario.id === action.id)
        ? { plan: { ...plan, active_id: action.id }, notice: null }
        : { plan };
    case 'load':
      return { plan: action.plan, notice: { kind: 'loaded' } };
    case 'start_over':
      return { plan: { ...emptyPlan(null, plan.business_id), currency: plan.currency }, notice: { kind: 'cleared' } };
  }
}

/** Consecutive edits of the same field share one history step. */
function fieldOf(action: Action): string | null {
  switch (action.type) {
    case 'set_drivers':
      return `drivers:${Object.keys(action.drivers).join()}`;
    case 'set_reserve':
      return `reserve:${Object.keys(action.plan).join()}`;
    case 'set_override':
      return action.override ? `override:${action.item}` : null;
    case 'set_vat':
    case 'set_rate':
    case 'set_opening_date':
      return action.type;
    default:
      return null;
  }
}

export function reduce(history: History, action: Action): History {
  if (action.type === 'undo') {
    const previous = history.past.at(-1);
    return previous ? { plan: previous, past: history.past.slice(0, -1), notice: null, field: null } : history;
  }
  const { plan, notice = null } = apply(history.plan, action);
  if (plan === history.plan) return history;
  // Looking at another scenario changes nothing worth undoing.
  if (action.type === 'select_scenario') return { ...history, plan, notice, field: null };
  const field = fieldOf(action);
  const continues = field !== null && field === history.field;
  return {
    plan,
    past: continues ? history.past : [...history.past, history.plan].slice(-MAX_HISTORY),
    notice,
    field,
  };
}
