import { describe, expect, it } from 'vitest';
import { daysBetween, isIsoDate, localIsoDate, validityOn } from '../../src/engine/dates.ts';
import { ratio, toNumber } from '../../src/engine/ratio.ts';
import {
  confidenceOn,
  lookup,
  middleOf,
  publishedRange,
  quartiles,
  transferFactor,
  versionOn,
  type Range,
} from '../../src/engine/resolve.ts';
import { normalisePrice } from '../../src/engine/units.ts';
import { CITY, COUNTRY, DISTRICT, OTHER_DISTRICT, context, datum, reference, transferable } from './fixtures.ts';

const numbers = (range: Range | undefined): number[] | null =>
  range ? [range.min, range.typical, range.max].map((value) => toNumber(value, 6)) : null;

describe('dates', () => {
  it('accepts only real calendar dates', () => {
    expect(['2026-02-28', '2028-02-29', '2026-02-29', '2026-13-01', '2026-1-1', '', '2026-12-23T00:00'].map(isIsoDate)).toEqual([
      true, true, false, false, false, false, false,
    ]);
  });

  it('counts whole days across a clock change', () => {
    expect(daysBetween('2026-03-26', '2026-03-28')).toBe(2);
    expect(daysBetween('2026-12-31', '2026-12-01')).toBe(-30);
  });

  it("uses the user's calendar day, not UTC", () => {
    expect(localIsoDate(new Date(2026, 0, 5, 0, 30))).toBe('2026-01-05');
  });

  it('reports where a date falls in a validity period', () => {
    const on = (date: string): string => validityOn(date, '2026-04-01', '2027-03-31');
    expect(['2026-03-31', '2026-04-01', '2027-02-28', '2027-03-01', '2027-03-31', '2027-04-01'].map(on)).toEqual([
      'not_yet', 'current', 'current', 'expiring', 'expiring', 'expired',
    ]);
    expect(validityOn('2026-01-01', null, null)).toBe('undated');
  });
});

describe('published ranges', () => {
  it('uses the geometric mean when a source gives only the ends', () => {
    // Published triplets such as 2-5-15 and 20-50-150 sit near it, far below the midpoint.
    expect(toNumber(middleOf(ratio(2000), ratio(15_000)))).toBe(5500);
    expect(toNumber(middleOf(ratio(20_000), ratio(150_000)))).toBe(55_000);
    expect(toNumber(middleOf(ratio(0), ratio(90)))).toBe(45);
    expect(toNumber(middleOf(ratio(101), ratio(102)))).toBe(101);
  });

  it('keeps a middle that the source states', () => {
    expect(numbers(publishedRange({ min: 2, typical: 5, max: 15, expiry: 'review' }).range)).toEqual([2, 5, 15]);
  });

  it('says so when a survey gives a single figure, but not for a price list', () => {
    expect(publishedRange({ typical: 7, expiry: 'review' }).method).not.toBeNull();
    expect(publishedRange({ typical: 7, expiry: 'law' }).method).toBeNull();
    expect(numbers(publishedRange({ typical: 7, expiry: 'law' }).range)).toEqual([7, 7, 7]);
  });

  it('takes the median and quartiles of a sample, whatever its order', () => {
    const sample = [848, 60, 74, 110, 130, 145, 150, 155.56, 160, 209.68, 240, 400];
    expect(numbers(quartiles(sample))).toEqual([120, 152.78, 224.84]);
    expect(() => quartiles([1, 2, 3])).toThrow(RangeError);
  });
});

describe('units', () => {
  const hours = ratio(160);
  const convert = (price: number, unit: Parameters<typeof normalisePrice>[1]): number =>
    toNumber(normalisePrice(ratio(price), unit, hours), 6);

  it('brings prices to a monthly, metric basis', () => {
    expect(convert(1200, 'year')).toBe(100);
    expect(convert(10, 'fte_hour')).toBe(1600);
    expect(convert(120, 'm2_year')).toBe(10);
    // 40 a square foot a year is 430.556 a square metre a year.
    expect(convert(40, 'sqft_year')).toBe(35.879701);
    expect(convert(1, 'sqft')).toBe(10.76391);
  });
});

describe('lookup ladder', () => {
  const at = (place: string, typical: number, extra = {}) => datum({ slot: 'x', place, typical, ...extra });

  it('prefers the finest level and reports which one it used', () => {
    const data = [at(COUNTRY.id, 1), at(CITY.id, 2), at(DISTRICT.id, 3)];
    const found = (entries: typeof data) => lookup('x', context({ reference: reference({ data: entries }) }));
    expect(found(data)).toMatchObject({ scope: 'neighborhood', place: 'One' });
    expect(found(data.slice(0, 2))).toMatchObject({ scope: 'city', place: 'City' });
    expect(found(data.slice(0, 1))).toMatchObject({ scope: 'country', place: 'Aland' });
    expect(found([])).toBeNull();
  });

  it('builds a city value from two districts, and calls it an estimate', () => {
    const data = [at(DISTRICT.id, 30, { min: 20, max: 40 }), at(OTHER_DISTRICT.id, 50, { min: 45, max: 60 })];
    const found = lookup('x', context({ chain: [CITY, COUNTRY], reference: reference({ data }) }));
    expect(found).toMatchObject({ scope: 'city', confidence: 'estimate' });
    expect(numbers(found?.range)).toEqual([20, 40, 60]);
  });

  it('does not let one district speak for the whole city', () => {
    const data = [at(DISTRICT.id, 30), at(COUNTRY.id, 9)];
    expect(lookup('x', context({ chain: [CITY, COUNTRY], reference: reference({ data }) }))).toMatchObject({ scope: 'country' });
  });

  it('merges the neighbourhoods inside a radius', () => {
    const data = [at(DISTRICT.id, 30), at(OTHER_DISTRICT.id, 50), at(CITY.id, 100)];
    const found = lookup('x', context({ nearby: [DISTRICT, OTHER_DISTRICT], reference: reference({ data }) }));
    expect(found).toMatchObject({ scope: 'radius_zone', confidence: 'benchmark' });
    expect(numbers(found?.range)).toEqual([30, 40, 50]);
  });

  it('reports the neighbourhood itself when the radius holds only one with data', () => {
    const data = [at(OTHER_DISTRICT.id, 50), at(CITY.id, 100)];
    const found = lookup('x', context({ nearby: [DISTRICT, OTHER_DISTRICT], reference: reference({ data }) }));
    expect(found).toMatchObject({ scope: 'neighborhood', place: 'Two' });
  });

  it('refuses to merge values in different currencies', () => {
    const data = [at(DISTRICT.id, 30), at(OTHER_DISTRICT.id, 50, { currency: 'BBB' }), at(CITY.id, 100)];
    const found = lookup('x', context({ chain: [CITY, COUNTRY], nearby: [DISTRICT, OTHER_DISTRICT], reference: reference({ data }) }));
    expect(found?.scope).not.toBe('radius_zone');
  });

  it('selects by premises size', () => {
    const data = [at(CITY.id, 1, { area_up_to: 150 }), at(CITY.id, 2, { area_above: 150 })];
    const typical = (area: number) =>
      lookup('x', context({ area: ratio(area), reference: reference({ data }) }))?.range.typical;
    expect([150, 150.01].map((area) => typical(area))).toEqual([ratio(1), ratio(2)]);
  });
});

describe('expiry', () => {
  const versions = [
    { id: 'old', valid_from: '2025-01-01', valid_until: '2025-12-31' },
    { id: 'now', valid_from: '2026-01-01', valid_until: '2026-12-31' },
    { id: 'next', valid_from: '2027-01-01', valid_until: '2027-12-31' },
  ];

  it('picks the version in force on the opening date', () => {
    expect(['2025-06-01', '2026-12-31', '2027-01-01'].map((date) => versionOn(versions, date)?.id)).toEqual(['old', 'now', 'next']);
  });

  it('falls back to the last lapsed version, and never to a future one', () => {
    expect(versionOn(versions, '2029-01-01')?.id).toBe('next');
    expect(versionOn(versions, '2024-01-01')).toBeNull();
  });

  it('lowers the confidence of lapsed data by one level', () => {
    expect(confidenceOn('verified', 'expired')).toBe('benchmark');
    expect(confidenceOn('benchmark', 'expired')).toBe('estimate');
    expect(confidenceOn('verified', 'expiring')).toBe('verified');
    const data = [datum({ slot: 'x', typical: 1, confidence: 'verified', valid_until: '2026-06-14' })];
    expect(lookup('x', context({ reference: reference({ data }) }))).toMatchObject({ validity: 'expired', confidence: 'benchmark' });
  });
});

describe('ranges carried between countries', () => {
  const run = (tradable: 0 | 0.5 | 1, country = 'AA') =>
    lookup(
      'x',
      context({
        country,
        chain: [{ id: `c-${country.toLowerCase()}`, scope: 'country', name: country }],
        reference: reference({ transferable: [transferable({ slot: 'x', tradable, min: 100, typical: 200, max: 300 })] }),
      }),
    );

  it('scales the local share by the price level, then converts', () => {
    // Prices in AA are half those in BB, and one BBB buys four AAA.
    expect(numbers(run(0)?.range)).toEqual([200, 400, 600]);
    expect(numbers(run(0.5)?.range)).toEqual([300, 600, 900]);
    expect(numbers(run(1)?.range)).toEqual([400, 800, 1200]);
  });

  it('is always a global estimate, except in the country it comes from', () => {
    expect(run(0)).toMatchObject({ scope: 'global', confidence: 'estimate', currency: 'AAA' });
    expect(run(0, 'BB')).toMatchObject({ scope: 'country', confidence: 'estimate', currency: 'BBB' });
    expect(numbers(run(0, 'BB')?.range)).toEqual([100, 200, 300]);
  });

  it('stays unknown without a price level, unless the goods are traded worldwide', () => {
    expect(run(0, 'CC')).toBeNull();
    expect(numbers(run(1, 'CC')?.range)).toEqual([1000, 2000, 3000]);
    expect(transferFactor(transferable({ slot: 'x', tradable: 0 }), 'ZZ', reference())).toBeNull();
  });

  it('carries shares of revenue unchanged', () => {
    const data = reference({ transferable: [transferable({ slot: 'x', tradable: 1, unit: 'revenue_share', min: 0.2, max: 0.45 })] });
    expect(numbers(lookup('x', context({ reference: data }))?.range)).toEqual([0.2, 0.3, 0.45]);
  });

  it('never carries anything when only local data is allowed', () => {
    const data = reference({ transferable: [transferable({ slot: 'x', tradable: 1, typical: 1 })] });
    expect(lookup('x', context({ reference: data }), { local_only: true })).toBeNull();
  });
});
