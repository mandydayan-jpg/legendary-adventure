import { CalcError } from './errors.ts';
import { fromInteger, mul, powerOfTen, ratio, roundToInteger, toNumber, type Ratio } from './ratio.ts';

/**
 * Money is a safe integer count of minor units (agorot, cents, yen).
 * The ceiling for one amount is a tenth of the safe-integer range: enough for the
 * largest business that the inputs allow, in the currency with the smallest unit.
 * Sums and products check the end of the range themselves.
 */
export const MAX_MINOR = 900_000_000_000_000;

/**
 * Currencies whose amounts do not have two decimals, as the Unicode CLDR lists
 * them. It follows ISO 4217, and drops minor units that nobody uses any more.
 */
const MINOR_DIGITS: Readonly<Record<string, number>> = {
  AFN: 0, ALL: 0, BIF: 0, CLP: 0, COP: 0, DJF: 0, GNF: 0, HUF: 0, IDR: 0, IQD: 0, IRR: 0,
  ISK: 0, JPY: 0, KMF: 0, KPW: 0, KRW: 0, LAK: 0, LBP: 0, MGA: 0, MMK: 0, PKR: 0, PYG: 0,
  RWF: 0, SOS: 0, SYP: 0, UGX: 0, VND: 0, VUV: 0, XAF: 0, XOF: 0, XPF: 0, YER: 0,
  BHD: 3, JOD: 3, KWD: 3, LYD: 3, OMR: 3, TND: 3,
};

const CURRENCY_CODE = /^[A-Z]{3}$/;

export function isCurrencyCode(value: string): boolean {
  return CURRENCY_CODE.test(value);
}

export function minorDigits(currency: string): number {
  if (!isCurrencyCode(currency)) {
    throw new CalcError('unknown_currency', `Invalid currency code: ${currency}`);
  }
  return Object.hasOwn(MINOR_DIGITS, currency) ? (MINOR_DIGITS[currency] ?? 2) : 2;
}

/** The only place where an exact amount becomes money. Rounds half away from zero. */
export function toMinor(amount: Ratio, currency: string): number {
  const minor = roundToInteger(mul(amount, powerOfTen(minorDigits(currency))));
  if (minor < 0n) throw new CalcError('negative', 'A cost cannot be negative');
  if (minor > BigInt(MAX_MINOR)) throw new CalcError('overflow', 'Amount exceeds the supported range');
  return Number(minor);
}

export function fromMinor(minor: number, currency: string): Ratio {
  return mul(fromInteger(minor), powerOfTen(-minorDigits(currency)));
}

/** Minor units as a plain decimal number, for display and export. */
export function minorToNumber(minor: number, currency: string): number {
  return toNumber(fromMinor(minor, currency), minorDigits(currency));
}

export function sumMinor(values: readonly number[]): number {
  let total = 0;
  for (const value of values) {
    if (!Number.isSafeInteger(value)) throw new CalcError('not_a_number', 'Sum of a non-integer amount');
    total += value;
    if (!Number.isSafeInteger(total)) throw new CalcError('overflow', 'Total exceeds the supported range');
  }
  return total;
}

/** Multiplies money by an exact factor (months, percent) and rounds once. */
export function scaleMinor(minor: number, factor: Ratio): number {
  const scaled = roundToInteger(mul(fromInteger(minor), factor));
  if (scaled < 0n) throw new CalcError('negative', 'A cost cannot be negative');
  if (scaled > BigInt(Number.MAX_SAFE_INTEGER)) throw new CalcError('overflow', 'Amount exceeds the supported range');
  return Number(scaled);
}

/**
 * Largest amount to accept for one line, in major units of the currency. A hundredth
 * of the ceiling leaves room for what is later multiplied by area, staff or months.
 */
export function maxTyped(currency: string): number {
  return toNumber(mul(ratio(MAX_MINOR / 100), powerOfTen(-minorDigits(currency))), 0);
}
