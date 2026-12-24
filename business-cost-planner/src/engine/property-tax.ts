import { ONE, ZERO, compare, div, mul, ratio, sub, type Ratio } from './ratio.ts';
import type { RentBasedTax } from './reference.ts';

/** Yearly tax on premises whose rental value is approximated by the yearly rent. */
export function rentBasedTax(yearlyRent: Ratio, tax: RentBasedTax, retail: boolean): Ratio {
  const fullReliefUpTo = ratio(tax.relief.full_up_to);
  const noReliefFrom = ratio(tax.relief.none_from);
  if (compare(yearlyRent, fullReliefUpTo) <= 0) return ZERO;

  const band = tax.bands.find((entry) => entry.up_to === null || compare(yearlyRent, ratio(entry.up_to)) < 0);
  if (!band) throw new RangeError('The last band of a rent-based tax must be open-ended');
  const full = mul(yearlyRent, ratio(retail ? band.retail_rate : band.rate));
  if (compare(yearlyRent, noReliefFrom) >= 0) return full;

  const relief = div(sub(noReliefFrom, yearlyRent), sub(noReliefFrom, fullReliefUpTo));
  return mul(full, sub(ONE, relief));
}
