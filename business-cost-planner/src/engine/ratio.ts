import { CalcError } from './errors.ts';

/**
 * Exact rational number. Every price, rate and quantity becomes a Ratio, so a
 * calculation is exact until the single rounding step that turns it into money.
 */
export interface Ratio {
  readonly n: bigint;
  /** Always positive. */
  readonly d: bigint;
}

const DECIMAL = /^([+-]?)(\d+)(?:\.(\d+))?(?:e([+-]?\d{1,3}))?$/i;

/** Guards against inputs such as 1e300 that would build enormous integers. */
const MAX_EXPONENT = 40;

function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const rest = x % y;
    x = y;
    y = rest;
  }
  return x;
}

function make(n: bigint, d: bigint): Ratio {
  if (d === 0n) throw new CalcError('division_by_zero', 'Division by zero');
  if (n === 0n) return ZERO;
  const divisor = gcd(n, d);
  const sign = d < 0n ? -1n : 1n;
  return { n: (sign * n) / divisor, d: (sign * d) / divisor };
}

export const ZERO: Ratio = { n: 0n, d: 1n };
export const ONE: Ratio = { n: 1n, d: 1n };

/**
 * Reads a finite number (through its shortest decimal form, so 35.4 is exactly
 * 354/10) or a plain decimal string.
 */
export function ratio(value: number | string): Ratio {
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new CalcError('not_a_number', `Not a finite number: ${String(value)}`);
  }
  const match = DECIMAL.exec(String(value).trim());
  if (!match) throw new CalcError('not_a_number', `Not a decimal number: ${String(value)}`);

  const [, sign = '', whole = '0', fraction = '', exponentText = '0'] = match;
  const exponent = Number(exponentText) - fraction.length;
  if (Math.abs(exponent) > MAX_EXPONENT) {
    throw new CalcError('overflow', `Exponent out of range: ${String(value)}`);
  }
  const digits = BigInt(whole + fraction) * (sign === '-' ? -1n : 1n);
  return exponent >= 0 ? make(digits * 10n ** BigInt(exponent), 1n) : make(digits, 10n ** BigInt(-exponent));
}

export function fromInteger(value: number): Ratio {
  if (!Number.isSafeInteger(value)) {
    throw new CalcError('overflow', `Not a safe integer: ${String(value)}`);
  }
  return make(BigInt(value), 1n);
}

export function add(a: Ratio, b: Ratio): Ratio {
  return make(a.n * b.d + b.n * a.d, a.d * b.d);
}

export function sub(a: Ratio, b: Ratio): Ratio {
  return make(a.n * b.d - b.n * a.d, a.d * b.d);
}

export function mul(...factors: readonly Ratio[]): Ratio {
  let n = 1n;
  let d = 1n;
  for (const factor of factors) {
    n *= factor.n;
    d *= factor.d;
  }
  return make(n, d);
}

export function div(a: Ratio, b: Ratio): Ratio {
  return make(a.n * b.d, a.d * b.n);
}

export function compare(a: Ratio, b: Ratio): -1 | 0 | 1 {
  const difference = a.n * b.d - b.n * a.d;
  if (difference === 0n) return 0;
  return difference < 0n ? -1 : 1;
}

export function minOf(a: Ratio, b: Ratio): Ratio {
  return compare(a, b) <= 0 ? a : b;
}

export function maxOf(a: Ratio, b: Ratio): Ratio {
  return compare(a, b) >= 0 ? a : b;
}

export function clamp(value: Ratio, low: Ratio, high: Ratio): Ratio {
  return maxOf(low, minOf(value, high));
}

/** Rounds to the nearest integer; exact halves move away from zero. */
export function roundToInteger(value: Ratio): bigint {
  const negative = value.n < 0n;
  const n = negative ? -value.n : value.n;
  const rounded = (2n * n + value.d) / (2n * value.d);
  return negative ? -rounded : rounded;
}

/** Rounds to a number of significant digits, so an estimate does not look exact. */
export function roundToSignificant(value: Ratio, digits: number): Ratio {
  if (!Number.isInteger(digits) || digits < 1 || digits > 15) {
    throw new CalcError('invalid_range', 'Significant digits must be 1-15');
  }
  if (value.n === 0n) return ZERO;
  const magnitude = value.n < 0n ? { n: -value.n, d: value.d } : value;
  // 10^exponent <= |value| < 10^(exponent + 1)
  let exponent = magnitude.n.toString().length - magnitude.d.toString().length;
  if (compare(magnitude, powerOfTen(exponent)) < 0) exponent -= 1;
  const step = powerOfTen(exponent - digits + 1);
  return mul(make(roundToInteger(div(value, step)), 1n), step);
}

/** Integer square root: the largest r with r * r <= value. */
function integerSqrt(value: bigint): bigint {
  if (value < 2n) return value;
  let estimate = 1n << BigInt(Math.ceil(value.toString(2).length / 2));
  for (;;) {
    const next = (estimate + value / estimate) / 2n;
    if (next >= estimate) return estimate;
    estimate = next;
  }
}

/** Square root to 20 decimal places, computed on integers so it is the same on every machine. */
export function sqrt(value: Ratio): Ratio {
  if (value.n < 0n) throw new CalcError('negative', 'Square root of a negative number');
  const scale = 10n ** 20n;
  return make(integerSqrt(value.n * value.d * scale * scale), value.d * scale);
}

export function powerOfTen(exponent: number): Ratio {
  if (!Number.isInteger(exponent) || Math.abs(exponent) > 2 * MAX_EXPONENT) {
    throw new CalcError('overflow', `Exponent out of range: ${String(exponent)}`);
  }
  return exponent >= 0 ? make(10n ** BigInt(exponent), 1n) : make(1n, 10n ** BigInt(-exponent));
}

/** For display and serialisation only; never feed the result back into money. */
export function toNumber(value: Ratio, fractionDigits = 12): number {
  const scale = 10n ** BigInt(fractionDigits);
  const scaled = roundToInteger(mul(value, make(scale, 1n)));
  const negative = scaled < 0n;
  const digits = (negative ? -scaled : scaled).toString().padStart(fractionDigits + 1, '0');
  const cut = digits.length - fractionDigits;
  return Number(`${negative ? '-' : ''}${digits.slice(0, cut)}.${digits.slice(cut) || '0'}`);
}
