import { ONE, div, mul, ratio, type Ratio } from './ratio.ts';

/** Units in which sources publish prices. */
export const UNITS = [
  'once',
  'month',
  'year',
  'm2',
  'sqft',
  'm2_month',
  'm2_year',
  'sqft_year',
  'fte',
  'fte_hour',
  'fte_month',
  'fte_year',
  'revenue_share',
  'rate',
] as const;
export type Unit = (typeof UNITS)[number];

/** What a normalised price is multiplied by. */
export type Driver = 'one' | 'area' | 'staff' | 'revenue';

const TWELVE = ratio(12);
/** One foot is exactly 0.3048 m. */
export const M2_PER_SQFT = ratio('0.09290304');

interface UnitRule {
  readonly driver: Driver;
  readonly factor: (hoursPerMonth: Ratio) => Ratio;
}

const RULES: Readonly<Record<Unit, UnitRule>> = {
  once: { driver: 'one', factor: () => ONE },
  month: { driver: 'one', factor: () => ONE },
  year: { driver: 'one', factor: () => div(ONE, TWELVE) },
  m2: { driver: 'area', factor: () => ONE },
  sqft: { driver: 'area', factor: () => div(ONE, M2_PER_SQFT) },
  m2_month: { driver: 'area', factor: () => ONE },
  m2_year: { driver: 'area', factor: () => div(ONE, TWELVE) },
  sqft_year: { driver: 'area', factor: () => div(ONE, mul(M2_PER_SQFT, TWELVE)) },
  fte: { driver: 'staff', factor: () => ONE },
  fte_hour: { driver: 'staff', factor: (hours) => hours },
  fte_month: { driver: 'staff', factor: () => ONE },
  fte_year: { driver: 'staff', factor: () => div(ONE, TWELVE) },
  revenue_share: { driver: 'revenue', factor: () => ONE },
  rate: { driver: 'one', factor: () => ONE },
};

export function driverOf(unit: Unit): Driver {
  return RULES[unit].driver;
}

/**
 * Converts a published price to the model's basis: once or per month,
 * per square metre, per full-time employee, or as a share of revenue.
 */
export function normalisePrice(price: Ratio, unit: Unit, hoursPerMonth: Ratio): Ratio {
  return mul(price, RULES[unit].factor(hoursPerMonth));
}
