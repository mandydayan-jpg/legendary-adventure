import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CalcError, type CalcErrorCode } from '../../src/engine/errors.ts';
import { exchangeRate, hasRate, type FxTable } from '../../src/engine/fx.ts';
import {
  MAX_MINOR,
  fromMinor,
  isCurrencyCode,
  maxTyped,
  minorDigits,
  minorToNumber,
  scaleMinor,
  sumMinor,
  toMinor,
} from '../../src/engine/money.ts';
import {
  ONE,
  ZERO,
  add,
  clamp,
  compare,
  div,
  fromInteger,
  mul,
  powerOfTen,
  ratio,
  roundToInteger,
  roundToSignificant,
  sqrt,
  sub,
  toNumber,
} from '../../src/engine/ratio.ts';

export function codeOf(action: () => unknown): CalcErrorCode | null {
  try {
    action();
  } catch (error) {
    if (error instanceof CalcError) return error.code;
    throw error;
  }
  return null;
}

const decimal = fc.double({ min: -1e9, max: 1e9, noNaN: true, noDefaultInfinity: true }).map((value) => ratio(value.toFixed(4)));

describe('exact ratios', () => {
  it('has none of the drift of binary floats', () => {
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(add(ratio(0.1), ratio(0.2))).toEqual(ratio(0.3));
    expect(mul(ratio(1.1), ratio(1.1))).toEqual(ratio('1.21'));
  });

  it('reads numbers through their shortest decimal form', () => {
    expect(ratio(35.4)).toEqual({ n: 177n, d: 5n });
    expect(ratio(1e-7)).toEqual({ n: 1n, d: 10_000_000n });
    expect(ratio('1.5e3')).toEqual({ n: 1500n, d: 1n });
    expect(ratio(-0)).toEqual(ZERO);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '', 'abc', '1,000', '0x10', '1e', '٣'])(
    'rejects %s',
    (value) => {
      expect(codeOf(() => ratio(value))).toBe('not_a_number');
    },
  );

  it('refuses exponents that would build enormous integers', () => {
    expect(codeOf(() => ratio(1e300))).toBe('overflow');
    expect(codeOf(() => ratio('1e-999'))).toBe('overflow');
  });

  it('refuses to divide by zero', () => {
    expect(codeOf(() => div(ONE, ZERO))).toBe('division_by_zero');
  });

  it('rounds halves away from zero, not to even', () => {
    expect(['0.5', '1.5', '2.5', '-0.5', '-2.5', '2.4999'].map((value) => roundToInteger(ratio(value)))).toEqual([
      1n, 2n, 3n, -1n, -3n, 2n,
    ]);
  });

  it('rounds to significant digits at any magnitude', () => {
    expect(toNumber(roundToSignificant(ratio(1249), 2))).toBe(1200);
    expect(toNumber(roundToSignificant(ratio(1250), 2))).toBe(1300);
    expect(toNumber(roundToSignificant(ratio(0.0999), 2))).toBe(0.1);
    expect(roundToSignificant(ZERO, 2)).toEqual(ZERO);
  });

  it('takes square roots on integers', () => {
    expect(sqrt(ratio(144))).toEqual(ratio(12));
    expect(toNumber(sqrt(ratio(2)), 12)).toBe(1.414213562373);
    expect(sqrt(ZERO)).toEqual(ZERO);
    expect(codeOf(() => sqrt(ratio(-1)))).toBe('negative');
  });

  it('obeys the laws of arithmetic', async () => {
    await fc.assert(
      fc.property(decimal, decimal, decimal, (a, b, c) => {
        expect(add(a, b)).toEqual(add(b, a));
        expect(mul(a, add(b, c))).toEqual(add(mul(a, b), mul(a, c)));
        expect(sub(add(a, b), b)).toEqual(a);
        if (b.n !== 0n) expect(mul(div(a, b), b)).toEqual(a);
        expect(compare(a, b)).toBe(-compare(b, a) + 0);
        expect(clamp(a, ratio(-5), ratio(5))).toEqual(compare(a, ratio(5)) > 0 ? ratio(5) : compare(a, ratio(-5)) < 0 ? ratio(-5) : a);
      }),
    );
  });
});

describe('money', () => {
  it('uses the minor unit of each currency', () => {
    expect(['ILS', 'JPY', 'KWD', 'USD', 'CLP'].map(minorDigits)).toEqual([2, 0, 3, 2, 0]);
    expect(toMinor(ratio('1234.5'), 'JPY')).toBe(1235);
    expect(toMinor(ratio('1.2345'), 'KWD')).toBe(1235);
  });

  it('rounds amounts that floats get wrong', () => {
    expect(Math.round(1.005 * 100)).toBe(100);
    expect(toMinor(ratio(1.005), 'ILS')).toBe(101);
    expect(toMinor(ratio(2.675), 'USD')).toBe(268);
    expect(toMinor(ratio(8.325), 'EUR')).toBe(833);
  });

  it('rejects negative and oversized amounts', () => {
    expect(codeOf(() => toMinor(ratio(-0.01), 'ILS'))).toBe('negative');
    expect(toMinor(ratio(MAX_MINOR), 'JPY')).toBe(MAX_MINOR);
    expect(codeOf(() => toMinor(ratio(MAX_MINOR + 1), 'JPY'))).toBe('overflow');
    expect(codeOf(() => toMinor(ONE, 'usd'))).toBe('unknown_currency');
  });

  it('adds only integers and stops before leaving the safe range', () => {
    expect(sumMinor([])).toBe(0);
    expect(sumMinor([1, 2, 3])).toBe(6);
    expect(codeOf(() => sumMinor([0.5]))).toBe('not_a_number');
    expect(codeOf(() => sumMinor([Number.NaN]))).toBe('not_a_number');
    expect(codeOf(() => sumMinor([Number.MAX_SAFE_INTEGER, 1]))).toBe('overflow');
    // Ten lines at the ceiling still add up.
    expect(sumMinor(Array.from({ length: 10 }, () => MAX_MINOR))).toBe(10 * MAX_MINOR);
  });

  it('scales by exact factors with one rounding', () => {
    expect(scaleMinor(10_005, ratio(0.18))).toBe(1801);
    expect(scaleMinor(5, ratio(0.1))).toBe(1);
    expect(codeOf(() => scaleMinor(MAX_MINOR, ratio(1000)))).toBe('overflow');
    expect(codeOf(() => scaleMinor(1, ratio(-1)))).toBe('negative');
  });

  it('survives a round trip through major units', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: MAX_MINOR }), fc.constantFrom('ILS', 'JPY', 'KWD'), (minor, currency) => {
        expect(toMinor(fromMinor(minor, currency), currency)).toBe(minor);
        expect(toMinor(ratio(minorToNumber(minor, currency)), currency)).toBe(minor);
      }),
    );
  });

  it('knows the largest amount a user may type', () => {
    expect(toMinor(ratio(maxTyped('ILS')), 'ILS')).toBe(MAX_MINOR / 100);
    expect(toMinor(ratio(maxTyped('JPY')), 'JPY')).toBe(MAX_MINOR / 100);
  });

  it('accepts only three capital letters as a currency', () => {
    expect(['USD', 'usd', 'US', 'USDT', '__proto__', ''].map(isCurrencyCode)).toEqual([true, false, false, false, false, false]);
  });
});

describe('exchange rates', () => {
  const table: FxTable = { base: 'EUR', as_of: '2026-12-22', rates: { EUR: 1, ILS: 3.6, USD: 1.08, JPY: 172 } };

  it('crosses through the base currency exactly', () => {
    expect(exchangeRate(table, 'USD', 'ILS')).toEqual(div(ratio(3.6), ratio(1.08)));
    expect(toMinor(mul(ratio(100), exchangeRate(table, 'USD', 'ILS')), 'ILS')).toBe(33_333);
    expect(exchangeRate(table, 'ILS', 'ILS')).toEqual(ONE);
  });

  it('prefers a rate typed by the user, in both directions', () => {
    const typed = [{ from: 'USD', to: 'ILS', rate: 4 }];
    expect(exchangeRate(table, 'USD', 'ILS', typed)).toEqual(ratio(4));
    expect(exchangeRate(table, 'ILS', 'USD', typed)).toEqual(ratio(0.25));
    expect(exchangeRate(table, 'EUR', 'ILS', typed)).toEqual(ratio(3.6));
  });

  it('never reads inherited properties as rates', () => {
    for (const code of ['XXX', 'constructor', '__proto__', 'toString']) {
      expect(codeOf(() => exchangeRate(table, 'EUR', code))).toBe('unknown_currency');
      expect(hasRate(table, code)).toBe(false);
    }
  });

  it('rejects zero, negative and non-numeric rates', () => {
    for (const rate of [0, -1, Number.NaN]) {
      expect(codeOf(() => exchangeRate({ ...table, rates: { EUR: 1, BAD: rate } }, 'EUR', 'BAD'))).toBe('unknown_currency');
    }
  });

  it('returns to the original amount after converting there and back', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 1_000_000_000 }), (minor) => {
        const there = mul(fromInteger(minor), exchangeRate(table, 'ILS', 'JPY'));
        expect(mul(there, exchangeRate(table, 'JPY', 'ILS'))).toEqual(fromInteger(minor));
      }),
    );
  });

  it('keeps powers of ten exact', () => {
    expect(mul(powerOfTen(3), powerOfTen(-3))).toEqual(ONE);
  });
});
