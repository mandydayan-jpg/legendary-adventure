import { minorToNumber, toMinor } from '../engine/money.ts';
import { add, mul, ratio, ONE } from '../engine/ratio.ts';
import type { Datum } from '../engine/reference.ts';
import type { SourceId } from './sources.ts';

/** The day the reference data was collected. */
export const COLLECTED = '2026-12-23';

/** Market data is re-checked twice a year, cost guides once a year. */
export const MARKET_MONTHS = 6;
export const GUIDE_MONTHS = 12;

type Entry = Omit<Datum, 'sources' | 'place' | 'currency' | 'as_of' | 'valid_until' | 'expiry'> & {
  readonly sources: readonly SourceId[];
  readonly as_of?: string;
};

export function addMonths(date: string, months: number): string {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, lastDay))).toISOString().slice(0, 10);
}

/** A figure set by law or by a public price list, with the dates the rule itself gives. */
export function statutory(place: string, currency: string, entry: Entry & { readonly valid_until: string | null }): Datum {
  return { ...entry, place, currency, as_of: entry.as_of ?? COLLECTED, expiry: 'law' };
}

/** A figure from listings, surveys or guides; it expires on our review date. */
export function surveyed(place: string, currency: string, entry: Entry, reviewMonths = GUIDE_MONTHS): Datum {
  const asOf = entry.as_of ?? COLLECTED;
  return { ...entry, place, currency, as_of: asOf, valid_until: addMonths(asOf, reviewMonths), expiry: 'review' };
}

/** The next year's version of a tariff that the law raises by a fixed rate. */
export function escalated(datum: Datum, rate: number, year: number, source: SourceId, note: string): Datum {
  // Published tariffs carry two decimals, so the update is rounded the same way.
  const raise = (value: number): number =>
    minorToNumber(toMinor(mul(ratio(value), add(ONE, ratio(rate))), datum.currency), datum.currency);
  return {
    ...datum,
    ...(datum.min === undefined ? {} : { min: raise(datum.min) }),
    ...(datum.typical === undefined ? {} : { typical: raise(datum.typical) }),
    ...(datum.max === undefined ? {} : { max: raise(datum.max) }),
    confidence: datum.confidence === 'verified' ? 'benchmark' : datum.confidence,
    sources: [...datum.sources, source],
    valid_from: `${String(year)}-01-01`,
    valid_until: `${String(year)}-12-31`,
    note: datum.note === undefined ? note : `${datum.note}. ${note}`,
  };
}
