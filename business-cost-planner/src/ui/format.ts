import type { ScenarioResult } from '../engine/compute.ts';
import { minorToNumber } from '../engine/money.ts';

const LOCALE = 'he-IL';
const cache = new Map<string, Intl.NumberFormat>();

function formatter(options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = JSON.stringify(options);
  const known = cache.get(key) ?? new Intl.NumberFormat(LOCALE, options);
  cache.set(key, known);
  return known;
}

/** Whole units of the currency: cents would suggest a precision that the data does not have. */
export function money(minor: number, currency: string): string {
  return formatter({ style: 'currency', currency, maximumFractionDigits: 0 }).format(minorToNumber(minor, currency));
}

/** The room that a text takes, in characters: direction marks and the like take none. */
export function characters(text: string): number {
  return text.replace(/\p{Cf}/gu, '').length;
}

/** The longest amount of a result, in characters. It sets the width of the columns and fields that hold amounts. */
export function longestAmount({ capex, opex, funding, currency }: ScenarioResult): number {
  return Math.max(...[capex, opex, funding].map(({ typical }) => characters(money(typical, currency))));
}

/** A price that takes part in a visible calculation, so its cents stay. */
export function unitPrice(amount: number, currency: string): string {
  return formatter({ style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(amount);
}

export function currencySymbol(currency: string): string {
  const parts = formatter({ style: 'currency', currency }).formatToParts(0);
  return parts.find((part) => part.type === 'currency')?.value ?? currency;
}

export function number(value: number, digits = 2): string {
  return formatter({ maximumFractionDigits: digits }).format(value);
}

/** `share` is a fraction: 0.18 reads 18%. */
export function percent(share: number, digits = 2): string {
  return formatter({ style: 'percent', maximumFractionDigits: digits }).format(share);
}

export function distance(meters: number): string {
  return meters < 1000 ? `${number(meters, 0)} מ'` : `${number(meters / 1000, meters < 10_000 ? 1 : 0)} ק"מ`;
}

const dates = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'UTC' });

export function date(iso: string): string {
  return dates.format(new Date(`${iso}T00:00:00Z`));
}

export function staleRates(asOf: string): string {
  return `שערי החליפין הם מ-${date(asOf)}, ותאריך הפתיחה מאוחר מהם. ההמרה היא אומדן בלבד.`;
}

/** Small amounts keep their cents; in large ones cents would suggest a precision that the data does not have. */
export function amountDigits(value: number, minorDigits: number): number {
  return value < 100 ? minorDigits : 0;
}

/** A line amount, without the currency that the table's heading already states. */
export function amount(value: number, minorDigits: number): string {
  return number(value, amountDigits(value, minorDigits));
}

/** Decimals for a rate: enough for five significant digits, but no meaningless ones after a rate in the thousands. */
export function rateDigits(rate: number): number {
  return rate < 100 ? 4 : rate < 10_000 ? 2 : 0;
}

/** The text of a number field: plain digits with separators, which the parser reads back. */
export function editable(value: number, digits: number): string {
  return value.toLocaleString('en-US', { maximumFractionDigits: digits });
}

/** Hebrew counts one thing differently from many. */
export function count(value: number, one: string, many: string): string {
  return value === 1 ? one : `${number(value, 0)} ${many}`;
}
