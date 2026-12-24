import { CalcError } from './errors.ts';
import { ONE, div, ratio, type Ratio } from './ratio.ts';
import type { FxOverride } from './schema.ts';

/** Units of each currency for one unit of the base. */
export interface FxTable {
  readonly base: string;
  readonly as_of: string;
  readonly rates: Readonly<Record<string, number>>;
}

/** Reference rates drift; after a week the interface asks for a fresh one. */
export const FX_FRESH_DAYS = 7;

function rateOf(table: FxTable, currency: string): Ratio {
  const rate = Object.hasOwn(table.rates, currency) ? table.rates[currency] : undefined;
  if (rate === undefined || !(rate > 0)) {
    throw new CalcError('unknown_currency', `No exchange rate for ${currency}`);
  }
  return ratio(rate);
}

/** Exact units of `to` for one unit of `from`. A rate typed by the user wins, in either direction. */
export function exchangeRate(table: FxTable, from: string, to: string, overrides: readonly FxOverride[] = []): Ratio {
  if (from === to) return ONE;
  const direct = overrides.find((entry) => entry.from === from && entry.to === to);
  if (direct) return ratio(direct.rate);
  const inverse = overrides.find((entry) => entry.from === to && entry.to === from);
  if (inverse) return div(ONE, ratio(inverse.rate));
  return div(rateOf(table, to), rateOf(table, from));
}

export function hasRate(table: FxTable, currency: string): boolean {
  return Object.hasOwn(table.rates, currency);
}
